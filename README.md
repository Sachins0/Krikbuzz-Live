# Krikbuzz Live

A mobile-first, real-time cricket match centre with AI commentary, over predictions, live leaderboard, moderated fan chat, grounded "Ask the Match" Q&A (with voice!), offline PWA scorecard, and Web Push wicket alerts.

Built as a single-origin TypeScript monorepo (`@krikbuzz/shared`, `@krikbuzz/server`, `@krikbuzz/client`) using free tiers where available.

- **What it does:** Delivers a live cricket match centre with a sequenced scoreboard/feed, predictions, fan chat, and guarded AI features.
- **How it is built:** React/Vite PWA + Node/Express/WebSocket services + PostgreSQL, with optional Redis and Gemini/Groq.
- **What I’d do next:** Validate the deployed service with the 50-client WebSocket test and add retention for old demo deliveries.

---

## Key Features

- **Live Scoreboard & Sequenced Feed (`M2`):** Ball-by-ball persistence in PostgreSQL with strictly monotonic integer `seq` across looping match cycles. Accurate Laws of Cricket scoring for wides, no-balls (+ bat runs), byes, leg-byes, wickets (run-outs excluded from bowler wickets), strike rotation, bowler changes, overs (`X.Y` legal balls only), run rate, and chase target/RRR.
- **Sub-Second Realtime Hub & Replay (`M3`):** Native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>` with per-socket replay-then-live buffering (zero gaps, zero duplicates during reconnect), room isolation, heartbeat cleanup, and client auto-reconnect with exponential backoff + jitter.
- **Predictions & Live Leaderboard (`M4`):** IPL **1-indexed over** predictions (`0-5`, `6-10`, `11+`), locked server-side as soon as the over's first delivery (even a wide) is bowled. DB `UNIQUE (match_id, cycle, user_id, innings, over_number)` prevents concurrent double predictions. Idempotent scoring (`10` exact, `3` adjacent, `0` miss) broadcasts live leaderboard updates over WS.
- **Fan Chat, Rate Limiting & AI Moderation (`M5`):** Realtime per-match chat, sliding-window rate limit (**5 messages / 10 seconds per user**, HTTP `429` + `Retry-After`, shared in Redis when configured), and pre-persist abuse moderation returning HTTP **`422`** (never stored or broadcast).
- **Grounded AI Features (`M6` & `G2`):**
  - Dual LLM adapter (**Google Gemini** via `@google/genai` primary + **Groq** REST failover) with timeouts and transient-failure cooldowns.
  - **Non-blocking 1-line commentary** generated asynchronously after each ball is broadcast so the `<1s` SLA is never delayed.
  - **Ask the Match** computes authoritative stats directly from Postgres (never asks an LLM to sum balls), verifies numeric grounding post-generation, and refuses off-topic / prompt-injection questions.
  - **Innings Summary (`G2`):** Automatically produces 3 grounded highlights when an innings ends.
  - *Transparency:* Whenever no LLM key is configured or free-tier quotas return `429`, responses explicitly label `"mode": "fallback"` (and UI badges show `Fallback` vs `AI`).
- **Horizontal Scaling (`G1`):** Redis pub/sub (`ioredis` dual client for **Upstash Redis** free tier) bridges ball, commentary, chat, leaderboard, and innings summary events across multiple server instances, plus Redis Lua sliding-window rate limiting. Automatically falls back to single-instance EventEmitter when `REDIS_URL` is unset.
- **Bonus Features (+30):**
  - **B1 — Wicket Push Notifications:** Web Push (`web-push` + VAPID keys) via Service Worker + live in-app wicket toast.
  - **B2 — Offline PWA Scorecard:** `manifest.webmanifest`, Service Worker shell/API cache, and `localStorage` persistence so the scorecard renders offline with an offline indicator.
  - **B3 — Voice "Ask the Match":** Browser Web Speech API (`SpeechRecognition`) mic input + optional spoken answer readout (`speechSynthesis`) with graceful unsupported-browser fallback.

## Feature Status

| Feature | Status | Notes |
|---|---|---|
| Auth, fan/admin roles | Implemented | Public sign-up creates fans; admin is provisioned from server environment variables. |
| Scoreboard, persisted balls, replay, WebSockets | Implemented | Live advancement depends on simulator/admin deliveries; production auto-simulation is disabled by default. |
| Predictions, leaderboard, chat, moderation, Ask | Implemented | See the API contract and tests below; live AI output depends on provider availability and configuration. |
| Innings summaries and push alerts | Implemented | Push requires VAPID keys and browser permission. |
| Offline PWA and voice Ask | Implemented | Browser support and permission requirements apply. |
| Production hosting | Configured, live verification pending | Render Blueprint is provided; verify the deployed URL, admin login, and WebSocket load before submission. |

## Test Logins

- **Fan:** use **Sign up** in the app to create a test fan account.
- **Admin:** set `ADMIN_EMAIL` and a strong, unique `ADMIN_PASSWORD` in the server environment. Startup seeding provisions/promotes that account and syncs its configured password. For review, provide a dedicated test admin login privately; do not publish shared passwords or use a default password on a public deployment.

## AI Usage Log

- **Application runtime:** Gemini is the primary LLM provider and Groq is the configured failover. They are used for optional ball commentary, chat moderation, match Q&A, and innings summaries; deterministic/grounded fallbacks are used when generation is disabled or unavailable.
- **Development assistance:** AI assistance was used to investigate provider errors, refine cooldown/configuration behavior, add regression tests, and update submission/deployment documentation. Changes were checked with project tests and type checking; the project author is responsible for reviewing and understanding the submitted code.

---

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the component diagram, data model, flows, and trade-offs; see [DECISIONS.md](DECISIONS.md) for contract decisions.

---

## Required API & WebSocket Contract

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/health` | Public | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always assigns `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | `200 { matches: [...] }` (always includes `id: "demo"`) |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `200 { balls: [...] }` ordered `seq ASC` for `seq > since` (default `0`) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Deliveries use `"type": "ball"` and strictly increasing integer `"seq"`. Replays missed balls before live events. |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`over` is **1-indexed IPL**; `bucket`: `"0-5" \| "6-10" \| "11+"`) |
| `GET /api/matches/:id/leaderboard` | Public | `200 { leaderboard: [...] }` |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` → `201 { message }` (`429` >5/10s, `422` abuse) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `200 { answer, sources, grounded, mode }` |
| `POST /api/matches/:id/simulate` | Bearer (`admin`) | Optional `{ action: "ball"\|"start"\|"stop", count, outcome }` |

Additive endpoints: `GET /api/matches/:id`, `GET /api/matches/:id/chat`, `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/summaries`, `GET/POST/DELETE /api/push/*`.

---

## Setup & Local Run

### Prerequisites
- Node.js `>= 20` and `npm`
- PostgreSQL database (free **Neon** cloud Postgres or local Postgres 18)
- Optional: **Upstash Redis** (`REDIS_URL`), **Gemini** / **Groq** API keys, **VAPID** keys

> Step-by-step instructions to get every free cloud secret: [CLOUD_SETUP.md](CLOUD_SETUP.md).

### 1. Install
```bash
git clone <your-repo-url> krikbuzz-live
cd krikbuzz-live
npm install
```

### 2. Configure
```bash
cp .env.example .env
# Edit .env with your DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD,
# and optional REDIS_URL, GEMINI_API_KEY, GROQ_API_KEY, VAPID_* keys.
```

### 3. Build, Migrate & Seed
```bash
npm run build
npm run migrate
npm run seed
```

### 4. Run
**Production-like single-origin mode (API + `/ws` + built React PWA on port 3000):**
```bash
SERVE_STATIC=true npm start
# PowerShell: $env:SERVE_STATIC="true"; npm start
```
Open `http://localhost:3000`.

**Development mode (hot reload):**
```bash
# Terminal 1 (API + WS on :3000)
npm run dev:server
# Terminal 2 (Vite dev server on :5173 proxying /api & /ws)
npm run dev:client
```

---

## Tests & Benchmarks

```bash
# Run all unit & component tests (shared + server + client)
npm test

# Run contract tests against PostgreSQL (uses isolated match ID and cleans up)
npm run test:contract --workspace=@krikbuzz/server

# 50-client concurrent WebSocket fan-out benchmark (<1000ms SLA)
npm run test:load

# Test against a live cloud deployment:
# WS_TARGET_URL=wss://your-service.onrender.com/ws?matchId=demo npm run test:load

# G1 2-instance Redis pub/sub + distributed rate-limit test (requires REDIS_URL)
npm run test:scale
```

---

## Cloud Deployment (Free Tiers Where Available)

1. Provision free **Neon** Postgres, **Upstash** Redis, **Gemini** / **Groq** API keys, and generate `JWT_SECRET` + `VAPID_*` keys per [CLOUD_SETUP.md](CLOUD_SETUP.md).
2. Deploy the root [Dockerfile](Dockerfile) to **Render** using [render.yaml](render.yaml). Its free web service may spin down after inactivity; use a paid always-on service if uninterrupted WebSockets are required. Koyeb requires new users to choose a paid plan.
3. Health check path: `GET /api/health`. Port: `3000`.

---

## Key Decisions & Trade-Offs

- **Single-origin Node server** (Express + `ws` + static React dist) instead of Vercel serverless: serverless functions cannot hold long-lived WebSockets or run a simulator. Single-origin HTTPS/WSS also eliminates CORS friction and unlocks PWA Service Workers + Web Push on mobile devices. The simulator is opt-in in production to avoid background LLM usage.
- **IPL 1-indexed overs (`over: 1` = `0.1–0.6`)** for predictions matching real fan expectations and tournament terminology.
- **Monotonic `seq` forever across `demo` loop cycles** (`cycle` increments, innings/overs reset) so reconnecting clients sending `since=<old_seq>` never get stuck after a match ends.
- **`DEMO_OVERS_PER_INNINGS=5`** default so prediction scoring, innings summaries (`G2`), and loop rollover occur every ~90s–3min (configurable up to `20` for full T20 length).
- **Dual LLM failover + explicit fallback labeling:** Free-tier LLMs cap daily RPM/RPD. Combining Gemini + Groq failover with deterministic, strictly grounded fallbacks guarantees zero feed downtime and zero fabricated stats.

## Assumptions & Limitations

- Free-tier cloud databases & LLMs impose daily/monthly quotas (e.g., Upstash 500K commands/mo; Gemini/Groq free RPD limits). The production defaults disable the simulator and LLM ball commentary; deterministic fallback commentary keeps the feed usable, while Q&A and moderation can call configured LLMs on demand.
- Long-running `demo` loops append rows to `balls` indefinitely; for multi-month continuous hosting on Neon's 0.5 GB free tier, periodic pruning of old cycles should be added.
- Web Push & Offline PWA require HTTPS (or `http://localhost` during local testing).
- Voice input (`B3`) relies on the browser Web Speech API (supported in Chrome/Edge; unsupported browsers see a clear message).
- `scrypt` password hashing runs in pure Node (`node:crypto`) for reliable cross-platform builds on Windows and Alpine Docker without native bindings.
