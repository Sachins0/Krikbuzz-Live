# Progress Log — Krikbuzz Live

> Updated after every milestone so any new session can resume cleanly.

## Status Summary
- **Current Phase:** Phase 3 — Build (MS-0 through MS-4 core backend complete; building `client/` + contract tests next)
- **Git Repo:** Initialized on branch `main`
- **Cloud Setup Guide:** [CLOUD_SETUP.md](CLOUD_SETUP.md) ready

## Completed
- **Phase 1 (Understand):** `REQUIREMENTS.md` (62 IDs) + `DECISIONS.md`.
- **Phase 2 (Design):** Researched 2026 free-tier limits; approved `PLAN.md`.
- **Repo Init & Cloud Guide:** `git init -b main`, `.gitignore`, `.env.example`, `CLOUD_SETUP.md`.
- **MS-0 (`@krikbuzz/shared`):** Zod contracts, DTOs, WS envelopes, cricket scoring engine, IPL 1-indexed prediction bucket/lock/scoring math. **12/12 unit tests passing.**
- **MS-1..MS-4 + G1/G2/B1 backend (`@krikbuzz/server`):** Express API (`health`, `auth`, `matches`, `simulate`, `predictions`, `leaderboard`, `chat`, `ask`, `push`), SQL migration (`001_init.sql`), seed (`demo` + env admin), `scrypt` + HS256 JWT auth & RBAC, sliding-window rate limiter (`5/10s`, Redis + memory fallback), AI layer (Gemini `@google/genai` + Groq failover + deterministic moderation/grounding/summary guardrails), non-blocking async commentary, `RealtimeHub` (replay-then-live buffer, heartbeat, room isolation), `PubSubBridge` (`ioredis` dual-client + memory fallback), `BallSimulator`, `PushService` (VAPID). **TypeScript builds clean; 12/12 unit tests pass; 50-client WS load benchmark passed (500/500 delivered, max latency 4ms).**

## Next
1. Build **`client/`** (mobile-first React + Vite + Tailwind CSS PWA: live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat, Ask the match + B3 voice, B1 push opt-in, B2 offline scorecard cache + Service Worker, auth modal, admin controls, loading/empty/error/reconnecting states, ARIA & keyboard basics).
2. Add **contract test suite** (`server/test/contract/`) covering `C-01`..`C-15` against Postgres (Neon or local Postgres 18 once `.env` is configured).
3. Add **`Dockerfile`**, **`render.yaml`**, `README.md`, `EVALUATION.md`, `DEMO.md`.
4. Run Phase 4 verification: clean-clone test, live end-to-end walkthrough, 2-instance Redis scale test (`npm run test:scale`), and strict evaluator subagent audit.

## Known Issues / Pending External Inputs
- Waiting for user to populate `.env` using [CLOUD_SETUP.md](CLOUD_SETUP.md) (`DATABASE_URL` Neon, `REDIS_URL` Upstash, `GEMINI_API_KEY`/`GROQ_API_KEY`, `JWT_SECRET`, `ADMIN_PASSWORD`, `VAPID_*`).
- `server/test/contract/` and live `test:scale` verification will execute once Postgres & Redis URLs are available.
