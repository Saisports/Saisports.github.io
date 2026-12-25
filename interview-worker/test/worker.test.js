// End to end under `wrangler dev` with the real Worker and Durable Object.
// Workers AI only runs on Cloudflare, so the test config drops the AI binding and sets TEST_AI=echo.
// WORKER_MAIN=dist/interview-me.js npm test checks the one-file bundle the same way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";

const dir = new URL("..", import.meta.url).pathname;
const SITE = "https://sathish-26-ai.github.io";

async function startDev(t, port, testAi, extra = []) {
  const conf = readFileSync(dir + "wrangler.toml", "utf8").replace(/\[ai\]\nbinding = "AI"\n/, "")
    .replace(/^main = .*$/m, `main = "${process.env.WORKER_MAIN || "src/index.js"}"`);
  writeFileSync(dir + `wrangler.test-${port}.toml`, conf);
  const state = `/tmp/iv-test-state-${port}`;
  rmSync(state, { recursive: true, force: true });
  const dev = spawn("npx", ["wrangler", "dev", "-c", `wrangler.test-${port}.toml`, "--port", String(port), "--ip", "127.0.0.1",
    "--persist-to", state, "--var", `TEST_AI:${testAi}`, ...extra],
    { cwd: dir, env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_PROXY: "127.0.0.1,localhost" }, detached: true });
  t.after(() => { try { process.kill(-dev.pid); } catch {} rmSync(dir + `wrangler.test-${port}.toml`, { force: true }); });
  let log = "";
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("wrangler dev didn't start:\n" + log)), 60000);
    const on = (d) => { log += d; if (/Ready on/.test(log)) { clearTimeout(to); resolve(); } };
    dev.stdout.on("data", on); dev.stderr.on("data", on);
  });
  return `http://127.0.0.1:${port}`;
}

test("an empty answer from the main model falls back to the second model", { timeout: 90000 }, async (t) => {
  const base = await startDev(t, 8796, "empty-then-fallback");
  const r = await fetch(base + "/ask", { method: "POST", headers: { "content-type": "application/json", Origin: SITE },
    body: JSON.stringify({ messages: [{ role: "user", content: "What does Sathish do?" }] }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).answer, "Fallback answer.");
});

test("worker answers from allowed origin and enforces limits", { timeout: 90000 }, async (t) => {
  const base = await startDev(t, 8798, "echo", ["--var", "PER_IP_PER_WINDOW:3"]);
  const askAs = (origin, messages) => fetch(base + "/ask", { method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ messages }) });

  const pre = await fetch(base + "/ask", { method: "OPTIONS", headers: { Origin: SITE } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), SITE);
  assert.equal((await askAs("https://evil.example", [{ role: "user", content: "hi" }])).status, 403);
  assert.equal((await askAs(null, [{ role: "user", content: "hi" }])).status, 403);
  assert.equal((await askAs(SITE, [{ role: "system", content: "x" }])).status, 400);

  const r1 = await askAs(SITE, [{ role: "user", content: "What does Sathish do?" }]);
  assert.equal(r1.status, 200);
  assert.match((await r1.json()).answer, /Last: What does Sathish do\?/);
  const r2 = await askAs(SITE, [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]);
  assert.match((await r2.json()).answer, /3 message/);
  assert.equal((await askAs(SITE, [{ role: "user", content: "third" }])).status, 200);
  const limited = await askAs(SITE, [{ role: "user", content: "fourth" }]);
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /try again in about/);

  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.ok, true);
});

test("AI twin: request, Verify code, one call token, read-only admin log", { timeout: 90000 }, async (t) => {
  const base = await startDev(t, 8795, "echo", ["--var", "ADMIN_KEY:adm-test-key", "--var", "VAPI_PRIVATE_KEY:pk-test", "--var", "VAPI_ORG_ID:org-1", "--var", "TEST_VERIFY:fake"]);
  const post = (path, body, extra = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", Origin: SITE, ...extra }, body: JSON.stringify(body) });
  assert.equal((await post("/twin/request", { phone: "12345", consent: true })).status, 400);
  assert.equal((await post("/twin/request", { phone: "+14155550100" })).status, 400); // no consent tick
  const r = await post("/twin/request", { name: "Asha", company: "Acme", phone: "+1 415 555 0100", consent: true });
  assert.equal(r.status, 200);
  const { id, secret, sent, channel } = await r.json();
  assert.equal(sent, true); assert.equal(channel, "whatsapp");
  assert.equal((await (await post("/twin/status", { id, secret, start: true })).json()).status, "pending"); // no call before the code
  assert.equal((await post("/twin/resend", { id, secret, channel: "sms" })).status, 200);
  assert.equal((await post("/twin/verify", { id, secret: "wrong", code: "123456" })).status, 429);
  assert.match((await (await post("/twin/verify", { id, secret, code: "000000" })).json()).error, /isn't right/);
  assert.equal((await (await post("/twin/verify", { id, secret, code: "123456" })).json()).status, "approved");
  // read-only admin log
  assert.match(await (await fetch(base + "/twin/admin")).text(), /AI twin requests/);
  assert.equal((await fetch(base + "/twin/admin/list")).status, 401);
  const list = await (await fetch(base + "/twin/admin/list", { headers: { authorization: "Bearer adm-test-key" } })).json();
  assert.equal(list.leads[0].phone, "+14155550100"); assert.equal(list.leads[0].status, "approved");
  assert.equal(list.leads[0].secretHash, undefined);
  assert.equal((await fetch(base + "/twin/admin/decide", { method: "POST", headers: { authorization: "Bearer adm-test-key" }, body: "{}" })).status, 404);
  const go = await (await post("/twin/status", { id, secret, start: true })).json();
  assert.equal(go.status, "start");
  assert.equal(go.assistantId, "a00ade37-4e97-4c73-ad9b-7c3523282f19");
  assert.equal(go.token.split(".").length, 3);
  assert.equal((await (await post("/twin/status", { id, secret, start: true })).json()).status, "called");
});

test("natural voice: answers come with audio until the daily budget runs out", { timeout: 90000 }, async (t) => {
  const base = await startDev(t, 8794, "echo", ["--var", "TEST_TTS:fake", "--var", "TTS_CHARS_PER_DAY:120"]);
  const askV = (q) => fetch(base + "/ask", { method: "POST", headers: { "content-type": "application/json", Origin: SITE },
    body: JSON.stringify({ messages: [{ role: "user", content: q }], voice: true }) }).then((r) => r.json());
  const g = await fetch(base + "/greeting.mp3");
  assert.equal(g.status, 200);
  assert.equal(g.headers.get("content-type"), "audio/mpeg");
  const a1 = await askV("What does Sathish do?");
  assert.ok(a1.answer && a1.audio, "first answer has audio");
  const a2 = await askV("And his projects?");
  assert.ok(a2.answer && a2.audio, "second answer has audio");
  const a3 = await askV("And his career so far, in full?");
  assert.ok(a3.answer && !a3.audio, "over the budget: text only, the page uses the browser voice");
  const plain = await (await fetch(base + "/ask", { method: "POST", headers: { "content-type": "application/json", Origin: SITE },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) })).json();
  assert.equal(plain.audio, undefined);
});

