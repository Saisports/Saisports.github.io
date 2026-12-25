# Interview me assistant

The "Interview me" button on the portfolio opens a small chat. Visitors talk (or type), the
browser turns speech into text and reads answers aloud (Web Speech API, free, no keys), and this
Cloudflare Worker answers in one to three sentences, only about Sathish's public profile.

- **Model:** Google Gemma 4 (26B) on Cloudflare Workers AI. It runs inside Cloudflare, so there is
  no API key to create. The free plan gives 10,000 Neurons a day, which is roughly 400 to 500
  questions; when they run out, the Worker says it can't answer and nothing is charged.
  If Gemma fails, it falls back to Llama 3.1 8B.
- **Facts:** `src/profile.json` (site + public LinkedIn). Edit it to change what the AI knows.
- **Limits** (in `wrangler.toml`): 12 questions per visitor every 10 minutes, 40 per visitor a day,
  300 for the whole site a day, 300 characters per question, last 6 messages of history,
  short answers. Only `ALLOWED_ORIGIN` (your site) can ask. Visitor IPs are stored only as a
  daily-changing hash, and counters reset each day.

## Your steps (about 10 minutes, on your laptop)

1. Sign up for a free Cloudflare account at dash.cloudflare.com if you don't have one.
2. Get the code and deploy:
   ```
   git clone https://github.com/sathish-26-ai/sathish-26-ai.github.io
   cd sathish-26-ai.github.io
   git checkout interview-me-voice
   cd interview-worker
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
   The first deploy asks you to pick a workers.dev subdomain. It prints an address like
   `https://interview-me.YOUR-SUBDOMAIN.workers.dev`.
3. Open that address with `/health` on the end. You should see `"ok": true`.
4. Put the address in `data.json` under `interview.server` (no trailing slash). The button stays
   hidden until this is set. Or send it to Claude and it will add it to the pull request.

No secrets are needed. Optional: `npx wrangler secret put VISITOR_SALT` with any random text
makes the visitor hashes harder to guess.

## Deploy without wrangler (Cloudflare API or connector)

`dist/interview-me.js` is the whole Worker in one module file, and `dist/metadata.json` holds its
settings. Upload both as script **interview-me**:

- Main module: `interview-me.js`, compatibility date `2026-11-01`
- Bindings: `AI` (Workers AI), `GUARD` (Durable Object, class `Guard`), plus the plain-text limits
- Migration: tag `v1`, new SQLite class `Guard`
- Secrets: none required (`VISITOR_SALT` optional)
- Then turn on its workers.dev route.

After changing `src/`, run `npm run bundle` to rebuild the file.

## Test locally

`npm test` runs unit tests and a `wrangler dev` test with a stand-in model (Workers AI only runs
on Cloudflare). No account needed.

## Later

- Your cloned voice (Fish Audio) can replace the browser voice, with a daily cap.
- The phone-line version (Twilio ConversationRelay + emailed code) is on the `interview-me` branch.

## Talk to my AI twin (second button)

Visitors leave their WhatsApp number (with a tick that you may keep it and message them). You get the
request on your admin page, message them on WhatsApp, and tap **Approve one call**. Their page then
unlocks one short Vapi web call (3 minutes) with the "Sathish AI twin" assistant.

- **Admin page:** `https://interview-me.sathish-26-ai.workers.dev/twin/admin`. Enter your admin key once on
  your phone. It lists name, company, number, a WhatsApp button and Approve or Decline. Numbers are
  deleted after 90 days.
- **Optional heads-up email** for each new request: set `APPS_SCRIPT_URL`, `APPS_SCRIPT_SECRET` (the Gmail
  Apps Script in about-me-line/email-apps-script) and `NOTIFY_EMAIL`.
- **Spending:** every approved call uses Vapi credit. Only calls you approve can start: the Worker signs a
  10-minute Vapi token for that one assistant and this site, after your approval, once.

Secrets to add (Cloudflare dashboard > Worker > Settings > Variables, as Secret, or `npx wrangler secret put NAME`):
- `ADMIN_KEY`: a long random password only you know (32+ characters).
- `VAPI_PRIVATE_KEY`: your Vapi private API key (Vapi dashboard > API Keys). Never put it in the page.
- `VAPI_ORG_ID`: your Vapi organization ID (Vapi dashboard > Org settings).

Then set `"twin": true` under `interview` in data.json to show the button.

**Your cloned voice:** make the ElevenLabs instant voice clone, add your ElevenLabs API key in Vapi
(Integrations / provider keys), then set the "Sathish AI twin" assistant's voice to provider 11labs with your
clone's voice ID. That's the only change; it uses the calm Vapi voice Zoe until then.
