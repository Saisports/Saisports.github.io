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
