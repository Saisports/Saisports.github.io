# Vapi phone version of Interview me

`system-prompt.txt` is the same prompt and profile the website uses, worded for a phone call.
Rebuild it after editing `src/profile.json` or `src/prompt.js`:

```
node --input-type=module -e "import fs from 'node:fs';const p=JSON.parse(fs.readFileSync('src/profile.json'));let t=fs.readFileSync('src/prompt.js','utf8').replace(/^import rawProfile.*$/m,'').replace(/^export /gm,'');fs.writeFileSync('vapi/system-prompt.txt',new Function('rawProfile',t+';return buildPrompt(\"phone\")')(p))"
```

Assistant "Sathish interview line" in Vapi: Claude Haiku 5.5, Vapi voice Zoe (calm, female, US),
Deepgram Flux transcriber, 4-minute call limit. No phone number is attached: buying or attaching
one is your call, and every call uses Vapi minutes.
