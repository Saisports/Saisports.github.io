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

Visitors enter their name, company and WhatsApp number, tick that you may keep it, and get a code by
WhatsApp from Twilio Verify on your personal Twilio account ("Send by text instead" if WhatsApp doesn't
arrive). The right code unlocks one short Vapi web call (3 minutes) with the "Sathish AI twin" assistant
in your cloned voice. No manual approval.

- **Your log:** `https://interview-me.sathish-26-ai.workers.dev/twin/admin` (read-only). Enter your admin
  key once on your phone. It lists name, company, number, when they verified and called, and a WhatsApp
  button to follow up. Numbers are deleted after 90 days.
- **Optional heads-up email** for each new request: set `APPS_SCRIPT_URL`, `APPS_SCRIPT_SECRET` and `NOTIFY_EMAIL`.
- **Limits:** 30 new numbers a day site-wide, 3 per visitor, 3 code sends and 5 code tries per request.
- **Spending:** Verify charges about $0.05 per successful verification plus a small message fee; each call
  uses Vapi and ElevenLabs credit. The Worker signs a 10-minute Vapi token for that one assistant and this
  site, once per verified number.

Secrets to add (Cloudflare dashboard > Worker > Settings > Variables, as Secret):
- `ADMIN_KEY`: done.
- `VAPI_PRIVATE_KEY` and `VAPI_ORG_ID`: from the Vapi dashboard.
- `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` (or `TWILIO_API_KEY_SID` + `TWILIO_API_KEY_SECRET`): your personal Twilio account.
- `TWILIO_VERIFY_SERVICE_SID`: create a Verify Service in the Twilio console (Verify > Services), with WhatsApp and SMS turned on.

Then set `"twin": true` under `interview` in data.json to show the button.

Your cloned voice is already set on the "Sathish AI twin" assistant in Vapi (ElevenLabs).
