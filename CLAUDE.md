# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

ChaiGo（チャイ語娘）is a Chinese-learning site for Japanese speakers, with tone and pinyin games, a grammar board, missions/badges, a weekly "race", and a LINE bot. It deploys to Vercel as a static site plus serverless functions. The repo has no build step and no root `package.json`.

- Frontend: static HTML pages at the repo root. Each page is paired with its own `.css`/`.js` and loads shared classic `<script defer>` files (`translations.js`, `i18n.js`, `navigation.js`, `mission-progress.js`, `learning-sync.js`, `line-login.js`). There is no bundler or module system on the client.
- Backend: `api/` holds Vercel Functions in ESM (`"type": "module"` in `api/package.json`). Its dependencies are installed separately.
- `backup/` is git-ignored. Don't treat anything in it as live code.

## Commands

```sh
npm ci --prefix api                      # install API deps (also needed by the tests, which load undici from api/)
node --test tests/*.test.cjs             # run all tests
node --test tests/race.test.cjs          # run one test file
node --test --test-name-pattern="themes rotate" tests/race.test.cjs   # run one test by name
npx vercel dev                           # run static pages and /api locally (needs vercel link or .env.local)
```

There is no linter or build command. Tonegame records need a Neon `DATABASE_URL`. Opening static HTML directly works for pages that don't call `/api` (see `tonegame-records-setup.md`).

## Architecture

### Shared logic is dual-loaded (browser and Node)
`mission-progress.js` and `race-engine.js` are written as IIFEs that work both as browser globals (`window.ChaiGoMissionProgress`) and as CommonJS (`module.exports`). The server also imports `mission-progress.js` (`api/_line-learning.js`, `api/auth/_learning.js`), so the point and streak rules are computed identically on the client and server. Keep these files free of DOM and Node-only APIs, and keep the dual export wrapper intact. `tests/*.test.cjs` are CommonJS and either `require` these files directly or evaluate client scripts with `vm.runInNewContext` and a fake `window` (see `tests/learning-sync.test.cjs`).

### Learning progress: guest vs. account
`learning-sync.js` picks a storage adapter based on the LINE login session (`window.ChaiGoLineSession`). Guests use browser storage. Logged-in users sync through `POST /api/auth/learning`, with an `X-Chaigo-Account` header that is checked against the session, so one account cannot write into another's adapter. The server stores progress in the Neon table `chaigo_learning_accounts`, which has `revision`, `activities` and `line_game` columns. Writes use optimistic retry on `revision`.

### Auth (`api/auth/`)
- `api/auth/[action].js` is a single dynamic route covering `me`, `logout`, `weekly-race` and `learning`. Most handlers are lazy-loaded with `import()`. `api/auth/line/[action].js` handles the LINE Login OAuth flow.
- `_session.js` keeps sessions in AES-256-GCM sealed cookies (`__Host-` prefix, with the cookie name used as AAD). It does not use a server session store. It needs `SESSION_SECRET` as 64 hex characters.
- Files prefixed with `_` in `api/` are shared helpers. Vercel does not expose them as routes.
- `vercel.json` has one cron job, a daily hit on `/api/auth/weekly-race`, which serves the anonymous weekly leaderboard.

### Weekly race
`race-engine.js` builds a score from the five radar axes (tone, pinyin, grammar, streak, missions). The axis weights rotate weekly through `themes`, and equipped badge rewards (`boosts`) add to the axes. The page logic is in `race.js`, and the server side is `api/auth/_race.js` and `_weekly.js`. The engine, the server and the tests must agree on the weights.

### LINE bot (`api/webhook.js` is the only webhook entry)
- `api/_line-webhook.js` verifies `x-line-signature` with HMAC over the raw request bytes, so don't read the parsed `req.body` for that. It also provides `replyToLine`.
- Per-user mode (`tone` / `pinyin` / `chat`) is chosen by fixed Japanese trigger phrases in `selectedLineMode` (`_line-learning.js`). The in-memory `userModes` map in `webhook.js` is a cache only. When `LINE_CHANNEL_SECRET` and `DATABASE_URL` are both set, `syncLineGameEvent` persists the mode and the game state in `line_game`. It also de-duplicates by `webhookEventId`, ignores stale timestamps and awards progress.
- Game handlers are `tonegame.js` and `pinyingame.js`.
- Chat mode has two paths:
  - Text goes to `chat.js` → Dify.
  - Voice goes `chat_stt.js` (OpenAI STT) → `chat.js` (Dify) → `chat_tts.js` (OpenAI TTS) → `chat_audio.js` (optional RVC voice conversion, falling back to the original MP3) → `chat_tts_blob.js` (public Vercel Blob) → LINE audio message.
  - RVC runs on a separate Mac behind a Cloudflare Tunnel. It has a 50-second budget from webhook receipt (`rvcDeadline`), and any failure falls back to plain TTS. See `line-voice-setup.md`.
- `_chat-errors.js` provides `checkResponse` and `safeErrorCode`. Logs deliberately avoid keys, audio URLs, conversation text and upstream error bodies, so keep it that way.
- `tests/line-voice.test.cjs` mocks all upstream HTTP with undici `MockAgent`. Tests never send real messages.

### Tone game records
`api/tonegame-records.js` stores anonymous plays in Neon. The cookie holds a random token, and only its SHA-256 hash is stored. Tables are auto-created on first request unless `TONEGAME_AUTO_MIGRATE=false` (schema in `api/tonegame-schema.sql`). Sessions and answers are idempotent (unique on `session_id` and `(session_id, question_order)`). Details are in `tonegame-records-setup.md`.

## Environment variables (server only)
`DATABASE_URL`, `SESSION_SECRET`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_LOGIN_CHANNEL_ID`, `LINE_LOGIN_CHANNEL_SECRET`, `LINE_LOGIN_CALLBACK_URL`, `OPENAI_API_KEY`, `DIFY_API_KEY`, `RVC_ENABLED` / `RVC_API_URL` / `RVC_API_KEY` / `RVC_TIMEOUT_MS`, `TONEGAME_AUTO_MIGRATE`. `.env.example` is the template, and real `.env*` files are git-ignored.

## Conventions
- UI strings and API error messages are in Japanese. Page text goes through `translations.js` / `i18n.js`, and `tests/i18n.test.cjs` checks the translations. Some comments and docs are in Traditional Chinese. Setup docs are in `line-voice-setup.md` (zh-TW) and `tonegame-records-setup.md` (ja).
- Audio assets for the tone game are in `ToneGame/audio/lv1..lv3` and are read directly by tests. Don't rename them without updating `tonegame-data.js` and the tests.
