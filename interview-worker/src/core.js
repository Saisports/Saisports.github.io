// Pure logic for the Interview me assistant, kept separate so it can be tested in Node.

export const num = (v, d) => (v === undefined || v === null || v === "" ? d : Number(v));

export const settings = (env) => ({
  perIpWindowMin: num(env.PER_IP_WINDOW_MINUTES, 10),
  perIpPerWindow: num(env.PER_IP_PER_WINDOW, 12),
  perIpPerDay: num(env.PER_IP_PER_DAY, 40),
  dailyCap: num(env.DAILY_CAP, 70),
  maxQuestionChars: num(env.MAX_QUESTION_CHARS, 300),
  maxHistory: num(env.MAX_HISTORY_MESSAGES, 6),
  maxAnswerTokens: num(env.MAX_ANSWER_TOKENS, 160),
});

export const allowedOrigins = (env) =>
  String(env.ALLOWED_ORIGIN || "https://sathish-26-ai.github.io").split(",").map((s) => s.trim()).filter(Boolean);

// Check and trim the conversation the page sends. Returns { messages } or { error }.
export function cleanMessages(body, s) {
  const list = body && Array.isArray(body.messages) ? body.messages : null;
  if (!list || !list.length) return { error: "Ask a question first." };
  const kept = [];
  for (const m of list.slice(-s.maxHistory)) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") {
      return { error: "That request didn't look right." };
    }
    const text = m.content.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const limit = m.role === "user" ? s.maxQuestionChars : 600;
    if (text.length > limit) {
      if (m === list[list.length - 1]) return { error: `Please keep your question under ${s.maxQuestionChars} characters.` };
      kept.push({ role: m.role, content: text.slice(0, limit) });
    } else kept.push({ role: m.role, content: text });
  }
  while (kept.length && kept[0].role !== "user") kept.shift(); // history starts with a question
  if (!kept.length || kept[kept.length - 1].role !== "user") return { error: "Ask a question first." };
  return { messages: kept };
}

// Pull the answer text out of a Workers AI result (OpenAI-style or classic shape),
// drop any reasoning, and make it fit to be read aloud.
export function answerText(result) {
  let t = "";
  if (result && Array.isArray(result.choices) && result.choices[0]) {
    const c = result.choices[0];
    t = (c.message && c.message.content) || c.text || "";
  } else if (result && typeof result.response === "string") t = result.response;
  else if (typeof result === "string") t = result;
  t = String(t)
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<\/?[a-z_]+>/gi, "")
    .replace(/[*_#`>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > 700) {
    const cut = t.slice(0, 700);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    t = end > 200 ? cut.slice(0, end + 1) : cut + "...";
  }
  return t;
}

// Limits, given a tiny key-value store with get/put/deleteAll (a Durable Object's storage).
// Counts per hashed visitor (per window and per day) and for the whole site per day.
export async function admit(store, visitor, now, s) {
  const day = new Date(now).toISOString().slice(0, 10);
  if ((await store.get("day")) !== day) {
    await store.deleteAll();
    await store.put("day", day);
  }
  const total = (await store.get("total")) || 0;
  if (total >= s.dailyCap) return { ok: false, why: "daily" };
  const vDay = (await store.get("vd:" + visitor)) || 0;
  if (vDay >= s.perIpPerDay) return { ok: false, why: "visitor-day" };
  const bucket = Math.floor(now / (s.perIpWindowMin * 60000));
  const wKey = `vw:${visitor}:${bucket}`;
  const vWin = (await store.get(wKey)) || 0;
  if (vWin >= s.perIpPerWindow) return { ok: false, why: "visitor-window", waitMin: Math.ceil(((bucket + 1) * s.perIpWindowMin * 60000 - now) / 60000) };
  await store.put("total", total + 1);
  await store.put("vd:" + visitor, vDay + 1);
  await store.put(wKey, vWin + 1);
  return { ok: true, left: s.dailyCap - total - 1 };
}

export const limitMessage = (g) =>
  g.why === "daily"
    ? "I've answered all the questions I can for today. Please reach Sathish on LinkedIn, or try again tomorrow."
    : g.why === "visitor-day"
      ? "You've reached today's question limit. Please reach Sathish on LinkedIn for more."
      : `You're asking quickly. Please try again in about ${g.waitMin} minute${g.waitMin === 1 ? "" : "s"}.`;

export async function hashVisitor(ip, day, salt = "") {
  const data = new TextEncoder().encode(`${salt}|${day}|${ip}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- "Talk to my AI twin": visitor leaves a phone number, Sathish checks it on WhatsApp and approves
// it from his admin page, then the visitor gets one short Vapi web call in his voice. ----

export const twinSettings = (env) => ({
  requestsPerDay: num(env.TWIN_REQUESTS_PER_DAY, 30),          // new numbers for the whole site per day
  requestsPerVisitorDay: num(env.TWIN_REQUESTS_PER_VISITOR_DAY, 3),
  approvalHours: num(env.TWIN_APPROVAL_HOURS, 48),             // an approval is good for one call within this time
  leadDays: num(env.TWIN_LEAD_DAYS, 90),                       // numbers are deleted after this many days
});

// +91 98765 43210, 0091-98765-43210 -> "+919876543210". Needs a country code. Returns "" if it doesn't look right.
export function normalPhone(raw) {
  let t = String(raw || "").trim().replace(/[\s().-]/g, "");
  if (t.startsWith("00")) t = "+" + t.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(t) ? t : "";
}
export const cleanName = (n) => String(n || "").replace(/[<>\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
export const randomId = (bytes = 16) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
const bump = async (store, key) => { const v = ((await store.get(key)) || 0) + 1; await store.put(key, v); return v; };

// Visitor asks for a call. Returns { ok, id } or { ok:false, why }.
export async function twinRequest(store, { phone, name, company, visitor, secretHash, id, now, s }) {
  const day = dayOf(now);
  if (((await store.get(`t:req:${day}`)) || 0) >= s.requestsPerDay) return { ok: false, why: "daily" };
  if (((await store.get(`t:vreq:${day}:${visitor}`)) || 0) >= s.requestsPerVisitorDay) return { ok: false, why: "visitor" };
  await bump(store, `t:req:${day}`);
  await bump(store, `t:vreq:${day}:${visitor}`);
  await store.put(`t:lead:${id}`, { id, phone, name, company, at: new Date(now).toISOString(), status: "pending", secretHash });
  return { ok: true, id };
}

// Sathish approves or declines a request from his admin page.
export async function twinDecide(store, { id, approve, now, s }) {
  const lead = await store.get(`t:lead:${id}`);
  if (!lead) return { ok: false, why: "missing" };
  lead.status = approve ? "approved" : "declined";
  lead.decidedAt = new Date(now).toISOString();
  if (approve) lead.approvedUntil = now + s.approvalHours * 3600000;
  await store.put(`t:lead:${id}`, lead);
  return { ok: true, status: lead.status };
}

// The visitor's page asks where its request stands. An approval is used up by the first call it starts.
export async function twinStatus(store, { id, secretHash, start, now }) {
  const lead = await store.get(`t:lead:${id}`);
  if (!lead || lead.secretHash !== secretHash) return { ok: false, why: "missing" };
  if (lead.status === "approved" && lead.approvedUntil < now) return { ok: true, status: "expired" };
  if (lead.status === "approved" && start) {
    lead.status = "called";
    lead.calledAt = new Date(now).toISOString();
    await store.put(`t:lead:${id}`, lead);
    return { ok: true, status: "start" };
  }
  return { ok: true, status: lead.status };
}

// Everything for Sathish's admin page, newest first. Old numbers and old day counters are deleted here.
export async function twinLeads(store, now, s) {
  const all = await store.list({ prefix: "t:" });
  const cutoff = now - s.leadDays * 86400000, today = dayOf(now), out = [];
  for (const [key, val] of all) {
    if (key.startsWith("t:lead:")) {
      if (Date.parse(val.at) < cutoff) await store.delete(key);
      else { const { secretHash, ...shown } = val; out.push(shown); }
    } else if (/^t:(req|vreq):/.test(key) && !key.includes(today)) await store.delete(key);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export const twinMessage = (why) => ({
  daily: "My AI twin has had all the requests it can take today. Please try again tomorrow, or reach Sathish on LinkedIn.",
  visitor: "You've already sent a few requests today. Sathish will be in touch on WhatsApp.",
  missing: "I couldn't find that request. Please send your number again.",
  locked: "That code was entered wrong too many times. Please send your number again.",
  sends: "You've asked for a few codes already. Please check WhatsApp and your texts.",
}[why] || "That didn't work. Please try again.");

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (t) => b64url(new TextEncoder().encode(t));

// A short-lived Vapi public token that can only start this one assistant, from this site.
export async function vapiToken({ privateKey, orgId, assistantId, origin, now, minutes = 10 }) {
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    orgId,
    token: { tag: "public", restrictions: { enabled: true, allowedOrigins: [origin], allowedAssistantIds: [assistantId] } },
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + minutes * 60,
  };
  const data = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(privateKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${data}.${b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))}`;
}

// ---- Natural voice (Deepgram Aura on Workers AI). Charged per character, so a daily character budget
// keeps it inside the free allowance; past it, the page falls back to the browser's own voice. ----
export const ttsSettings = (env) => ({
  on: (env.TTS || "on") === "on",
  model: env.TTS_MODEL || "@cf/deepgram/aura-1",
  speaker: env.TTS_SPEAKER || "athena",
  charsPerDay: num(env.TTS_CHARS_PER_DAY, 3000),
  charsPerVisitorDay: num(env.TTS_CHARS_PER_VISITOR_DAY, 800),
  maxChars: num(env.TTS_MAX_CHARS, 500),
});

// Counts characters spoken per day, site-wide and per visitor. Returns true if this answer may be spoken.
export async function ttsAllow(store, { visitor, chars, now, s }) {
  if (chars > s.maxChars) return false;
  const day = new Date(now).toISOString().slice(0, 10);
  if ((await store.get("day")) !== day) {
    const keep = await store.list({ prefix: "greet:" }); // the cached greeting survives the daily reset
    await store.deleteAll();
    for (const [k, v] of keep) await store.put(k, v);
    await store.put("day", day);
  }
  const total = (await store.get("chars")) || 0, mine = (await store.get("v:" + visitor)) || 0;
  if (total + chars > s.charsPerDay || mine + chars > s.charsPerVisitorDay) return false;
  await store.put("chars", total + chars);
  await store.put("v:" + visitor, mine + chars);
  return true;
}

export function toBase64(bytes) {
  const u8 = new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Twilio Verify for the AI twin: the visitor proves their number with a WhatsApp (or SMS) code. ----
// Looks up a request by its secret and counts code attempts and sends. Returns { ok, lead } or { ok:false, why }.
export async function twinUse(store, { id, secretHash, kind, max }) {
  const lead = await store.get(`t:lead:${id}`);
  if (!lead || lead.secretHash !== secretHash) return { ok: false, why: "missing" };
  const field = kind === "send" ? "sends" : "tries";
  if ((lead[field] || 0) >= max) return { ok: false, why: kind === "send" ? "sends" : "locked" };
  lead[field] = (lead[field] || 0) + 1;
  await store.put(`t:lead:${id}`, lead);
  const { secretHash: _h, ...shown } = lead;
  return { ok: true, lead: shown };
}

// The code checked out: this number may place one call within the approval window.
export async function twinVerified(store, { id, now, s }) {
  const lead = await store.get(`t:lead:${id}`);
  if (!lead) return { ok: false, why: "missing" };
  lead.status = "approved";
  lead.verifiedAt = new Date(now).toISOString();
  lead.approvedUntil = now + s.approvalHours * 3600000;
  await store.put(`t:lead:${id}`, lead);
  return { ok: true };
}
