# Minecraft multi-bot host (v2)

Run: `npm install && MC_HOST=your.server BOTS=pixi,wispy,SenpaiSpider OWNERS=YourName npm start`

Env: MC_HOST, MC_PORT, MC_VERSION, MC_AUTH (offline|microsoft), BOTS (comma list), OWNERS (players allowed to command bots; required),
DASH_PASSWORD, AUTO_AFK (default true: idle bots do random AFK moves), COMMANDS_FILE.
Deploy on Render/Railway/VPS with `npm start`; ping `/health` with UptimeRobot on free tiers.

## Commands (typed in game chat by an OWNER, or in the dashboard)
Compact: `*<bot|all> <action><target>!<careful><state>`   e.g. `*wispy killpixelbrine!11`, `*pixi dropinv!01`
Flags default to 11. state 0 turns that action off. Chain with `;` (long tasks replace each other, put them last).
Stop: `*pixi 0` or `*all 0`.
Actions: afk, guard (follow a player and fight nearby mobs), mineforward, follow, kill, attack, look, tp, dropinv, skin, ping, help, stop.
Legacy: `!ping`, `!kill name` go to the first bot; `!all <cmd>` goes to every bot.
Shortcuts: `*pixi makecmd perm farm mineforward!11` (saved to commands.json) or `temp` (memory only). Use with `*pixi farm`. `delcmd <alias>` removes one.

Careful flag: mineforward sneaks and stops at lava, water or drops; afk only looks and jumps; follow/kill never dig; dropinv keeps tools.
Notes: skin sends `/skin <name>` (needs SkinsRestorer). tp walks to the player. Bots resume their last task after reconnect or death.
Java only (mineflayer). For Bedrock players, use a Geyser-enabled Java server. Free hosts wipe commands.json on redeploy.

## AI operator (optional)
Env: AI_API_KEY, AI_PROVIDER (anthropic|gemini|mistral|groq|cerebras|openai + AI_BASE_URL), AI_MODEL, DASH_PASSWORD (required), GITHUB_REPO (owner/name), GITHUB_TOKEN, GITHUB_BRANCH (main),
AI_MAX_COMMITS_PER_HOUR (5), AI_AUTO=true (lets it fix repeated code errors itself, max once per 30 min).
Type requests in the dashboard AI box. It can send bot commands and edit repo files; edits are syntax-checked, pushed as one commit, and Render redeploys. ai.js is locked.

AI limits (env): AI_TIMEOUT (seconds per request, default 600), AI_CALL_TIMEOUT (per model call, 120), AI_MAX_ROUNDS (12). Requests run in the background and queue; progress shows in the dashboard.
Small-context providers (cerebras) automatically use smaller reads and trimmed history. Override with AI_MAX_TOKENS, AI_READ_CHARS, AI_CTX_CHARS.
