# Architecture & Implementation Plan — Krikbuzz Live

> Status: **Awaiting user approval before Phase 3 build starts.**
> Related docs: [REQUIREMENTS.md](REQUIREMENTS.md) · [DECISIONS.md](DECISIONS.md) · [docs/problem_statement.md](docs/problem_statement.md) · [docs/evaluation_checklist.md](docs/evaluation_checklist.md)

---

## 1. System Architecture

Single-origin full-stack TypeScript monorepo (`npm workspaces`: `shared`, `server`, `client`). In production, one Node.js server serves the REST API (`/api/*`), WebSocket hub (`/ws`), and built React PWA static files over HTTPS/WSS—eliminating CORS issues and enabling Web Push + Offline PWA on mobile devices.

```mermaid
flowchart LR
  subgraph Clients["Clients (Mobile-First PWA)"]
    Browser["React + Vite PWA\n(Scoreboard, Feed, Predictions,\nChat, Ask + Voice, Offline Cache)"]
    Eval["Automated Tests /\n50 Concurrent WS Clients"]
  end

  subgraph Edge["Cloud Host (Koyeb / Render Free Tier — HTTPS/WSS)"]
    subgraph Node1["Node Instance 1 (Express + ws)"]
      API1["REST API\n/api/health, /auth, /matches,\n/predictions, /chat, /ask, /simulate, /push"]
      Hub1["WS Hub (/ws)\nReplay-then-live queue + heartbeat"]
      Sim["Ball Simulator\n(demo match, <=3s/ball, loops forever)"]
      AI["AI Service Layer\n(Commentary, Ask, Moderation, Summary)"]
    end
    subgraph Node2["Node Instance 2 (G1 Horizontal Scale)"]
      API2["REST API"]
      Hub2["WS Hub (/ws)"]
    end
  end

  PG[("PostgreSQL\n(Neon Free Tier / Supabase /\nLocal Postgres 18)")]
  Redis[("Redis Pub/Sub & Rate Limit\n(Upstash Free Tier — ioredis)\n[Optional; single-node fallback]")]
  LLM["Free LLM Providers\nPrimary: Gemini (@google/genai)\nFailover: Groq REST API"]
  PushSvc["Browser Push Services\n(Web Push VAPID)"]

  Browser <-->|HTTPS + WSS| API1
  Browser <-->|WSS| Hub1
  Eval <-->|HTTP + 50x WSS| API1
  Eval <-->|50x WSS| Hub1
  Eval <-->|WSS| Hub2

  Sim --> API1
  API1 --> PG
  API2 --> PG
  Hub1 -->|Catch-up seq > since| PG
  Hub2 -->|Catch-up seq > since| PG

  API1 -->|Publish ball/chat/etc.| Redis
  API2 -->|Publish ball/chat/etc.| Redis
  Redis -->|Subscribe fan-out| Hub1
  Redis -->|Subscribe fan-out| Hub2

  API1 -.->|Async non-blocking commentary\n+ sync moderation/ask| AI
  AI --> LLM
  API1 -.->|Wicket deliveries| PushSvc
  PushSvc -.-> Browser
```

### Key Architectural Invariants
1. **Live feed never waits for AI (`M6-02`)**: `matchService.recordBall()` commits the delivery, updates the match state, scores any completed over, and publishes `type: "ball"` **immediately** (<100ms typical). AI commentary and G2 innings summaries run asynchronously after emit and push separate `type: "commentary"` / `type: "innings_summary"` events.
2. **Gapless, duplicate-free WS replay (`M3-02`)**: Each reconnecting socket starts in `replaying` state. Live events arriving from the hub/Redis while Postgres queries `seq > since` are pushed to a per-socket buffer. Once DB rows are sent in `seq ASC` order, the hub flushes buffered events with `seq > lastSentSeq` and atomically transitions the socket to `live`.
3. **Strict monotonic `seq` across loops (`D-P05`)**: `matches.next_seq` increments forever via transactional `UPDATE ... RETURNING`. When a `demo` match finishes innings 2, `cycle` increments (`cycle + 1`), innings resets to `1`, overs reset to `0`, and `seq` continues incrementing seamlessly so clients holding `since=<old_seq>` never stall.
4. **Concurrency-safe predictions (`M4-02`, `M4-03`, `M4-04`)**: Prediction insertion runs in a transaction checking match state & over lock, guarded by a Postgres `UNIQUE (match_id, cycle, user_id, innings, over)` constraint (`23505` → HTTP `409`). Over scoring is idempotent (`scored_at IS NULL` check inside the ball-insert transaction).
5. **Grounded AI (`M6-03`, `M6-04`)**: "Ask the match" never asks an LLM to sum raw balls. SQL/TypeScript computes an authoritative match stats snapshot (team scores, run rate, top batters, top bowlers, recent over breakdown, boundaries, wickets). Post-generation guardrails verify every number in the response exists in the allowed snapshot set; off-topic/unanswerable/prompt-injection queries are refused cleanly.
6. **Zero-cost resilience**: Single-node EventEmitter replaces Redis automatically when `REDIS_URL` is unset. Explicit `mode: "llm" | "fallback"` flags ensure degraded AI fallback (missing key or `429`) is never disguised as live LLM output.

---

## 2. Components & Responsibilities

| Component | Path | Responsibility |
|---|---|---|
| Shared Contracts & Math | `shared/src/` | Zod schemas, TS DTO types, pure cricket scoring engine (extras, legal balls, run rate, batter/bowler figures, innings transitions), prediction bucket mapping & `10 / 3 / 0` scoring matrix. |
| Config & Bootstrap | `server/src/config.ts`, `index.ts`, `app.ts` | Validated env config, Express app factory, HTTP + `/ws` server lifecycle, graceful SIGTERM/SIGINT shutdown (stops simulator, closes WS, drains DB & Redis). |
| Persistence Layer | `server/src/db/` | `pg` Pool with Neon SSL detection, idempotent SQL migration runner (`001_init.sql`), startup seed for `demo` match and optional env-configured `admin` user. |
| Auth & Security | `server/src/auth/`, `middleware/auth.ts` | `crypto.scrypt` password hashing (16-byte random salt + `timingSafeEqual`), HS256 JWT sign/verify, `requireAuth` (`401`), `requireRole('admin')` (`403`), Helmet/CORS headers, safe `{ error, code }` error handler. |
| Match Service | `server/src/services/matchService.ts` | Transactional ball commit with monotonic `seq`, scorecard computation (current cycle), over-completion trigger for prediction scoring, innings-end trigger for G2 summary, automatic loop rollover for `demo`, wicket push trigger, and DB snapshot aggregation for `/ask`. |
| Ball Simulator | `server/src/services/simulator.ts` | Realistic IPL-style cricket generator (two fictional T5/T20 squads with full batting/bowling lineups, dot/1/2/3/4/6, wides, no-balls, byes, leg-byes, wickets, strike rotation, bowler rotation). Runs on `SIMULATOR_INTERVAL_MS` (`2800ms` default) when `SIMULATOR_ENABLED=true`. Supports manual admin step/batch/start/stop/forced-outcome. |
| Prediction Service | `server/src/services/predictionService.ts` | 1-indexed IPL over validation, server-side lock check against current active/completed over, unique DB insert (`409` on duplicate/locked), idempotent over scoring (`10`/`3`/`0`), tie-broken leaderboard queries. |
| Chat & Rate Limiter | `server/src/services/chatService.ts`, `middleware/rateLimit.ts` | Sliding-window **5 msg / 10s per user** rate limiter (Redis ZSET Lua/multi script when `REDIS_URL` is set, in-memory fallback otherwise, HTTP `429` + `Retry-After`). Calls moderation **before** DB insert/WS emit (HTTP `422` on abuse). |
| AI Service Layer | `server/src/ai/` | Unified `LLMProvider` (Gemini `@google/genai` primary, Groq REST secondary/failover, timeout & `429` handling). Four focused modules: `commentary.ts` (async 1-line ball commentary), `ask.ts` (DB snapshot + guardrails + refusal), `moderation.ts` (deterministic pre-filter + LLM toxicity check), `summary.ts` (G2 3-highlight innings summary). |
| Realtime Hub & Pub/Sub | `server/src/realtime/` | `ws` room manager indexed by `matchId`, 30s ping/pong heartbeat, replay-then-live buffering queue, `PubSubBridge` with dedicated `ioredis` publisher & subscriber clients (or local EventEmitter when Redis is unset). |
| Web Push Service | `server/src/services/pushService.ts` | `web-push` with VAPID keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`), stores subscriptions in Postgres, cleans up expired `404`/`410` subscriptions, dispatches notifications on wicket balls. |
| Mobile-First PWA Client | `client/src/` | Responsive React UI (sticky live scoreboard, tabbed mobile layout, multi-column desktop layout), auto-reconnecting `useMatchSocket` tracking `lastSeq`, offline scorecard/balls cache (`localStorage`/IndexedDB), Service Worker (`sw.js`) for offline shell + push alerts, Web Speech API voice Q&A (`useVoiceAsk`). |

---

## 3. Data Model (PostgreSQL — `001_init.sql`)

```sql
-- Users (fan / admin)
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Matches (always includes id = 'demo')
CREATE TABLE matches (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  short_title         TEXT NOT NULL,
  team_a              TEXT NOT NULL,
  team_b              TEXT NOT NULL,
  team_a_short        TEXT NOT NULL,
  team_b_short        TEXT NOT NULL,
  venue               TEXT NOT NULL,
  overs_per_innings   INT  NOT NULL DEFAULT 5 CHECK (overs_per_innings BETWEEN 1 AND 50),
  status              TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'innings_break', 'completed')),
  current_cycle       INT  NOT NULL DEFAULT 1,
  current_innings     INT  NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  next_seq            BIGINT NOT NULL DEFAULT 1,
  is_demo             BOOLEAN NOT NULL DEFAULT FALSE,
  loop_forever        BOOLEAN NOT NULL DEFAULT FALSE,
  toss_summary        TEXT NOT NULL DEFAULT '',
  state_json          JSONB NOT NULL DEFAULT '{}'::jsonb, -- active batters/bowler/lineups/target/result
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Balls (every delivery, strictly monotonic seq per match across cycles)
CREATE TABLE balls (
  id             BIGSERIAL PRIMARY KEY,
  match_id       TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq            BIGINT NOT NULL,
  cycle          INT NOT NULL,
  innings        INT NOT NULL CHECK (innings IN (1, 2)),
  over_number    INT NOT NULL CHECK (over_number >= 1), -- 1-indexed IPL convention
  ball_in_over   INT NOT NULL CHECK (ball_in_over >= 1), -- legal ball 1..6 (for extras, current ball count)
  is_legal       BOOLEAN NOT NULL,
  batter         TEXT NOT NULL,
  non_striker    TEXT NOT NULL,
  bowler         TEXT NOT NULL,
  runs_bat       INT NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  extras_type    TEXT CHECK (extras_type IN ('wd', 'nb', 'b', 'lb')),
  extras_runs    INT NOT NULL DEFAULT 0 CHECK (extras_runs >= 0),
  total_runs     INT NOT NULL CHECK (total_runs >= 0),
  is_wicket      BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type    TEXT,
  dismissed_batter TEXT,
  score_snapshot JSONB NOT NULL, -- { runs, wickets, legalBalls, overs, runRate, target, ... }
  commentary     TEXT,
  commentary_mode TEXT CHECK (commentary_mode IN ('llm', 'fallback')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);
CREATE INDEX idx_balls_match_seq ON balls (match_id, seq ASC);
CREATE INDEX idx_balls_match_cycle_innings_over ON balls (match_id, cycle, innings, over_number);

-- Predictions (one per fan per match/cycle/innings/over)
CREATE TABLE predictions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id      TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle         INT NOT NULL,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings       INT NOT NULL CHECK (innings IN (1, 2)),
  over_number   INT NOT NULL CHECK (over_number >= 1), -- 1-indexed IPL convention
  bucket        TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs   INT,
  actual_bucket TEXT CHECK (actual_bucket IN ('0-5', '6-10', '11+')),
  points        INT,
  scored_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, cycle, user_id, innings, over_number)
);
CREATE INDEX idx_predictions_match_user ON predictions (match_id, user_id);
CREATE INDEX idx_predictions_unscored ON predictions (match_id, cycle, innings, over_number) WHERE scored_at IS NULL;

-- Fan Chat
CREATE TABLE chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id        TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name       TEXT NOT NULL,
  text            TEXT NOT NULL,
  moderation_mode TEXT NOT NULL DEFAULT 'llm' CHECK (moderation_mode IN ('llm', 'fallback')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_chat_match_created ON chat_messages (match_id, created_at DESC);

-- G2: AI Innings Summaries (exactly one per cycle+innings)
CREATE TABLE innings_summaries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle        INT NOT NULL,
  innings      INT NOT NULL CHECK (innings IN (1, 2)),
  team_name    TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  highlights   JSONB NOT NULL, -- string[3]
  mode         TEXT NOT NULL CHECK (mode IN ('llm', 'fallback')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, cycle, innings)
);

-- B1: Web Push Subscriptions (wickets)
CREATE TABLE push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  match_id   TEXT REFERENCES matches(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

> **Note on `balls` growth during long `demo` uptime**: On Neon free tier (0.5 GB), ~100,000 balls ≈ ~40 MB. Still, we keep the schema indexed by `(match_id, seq)` for fast catch-up and note retention pruning in README limitations. Also leaderboard aggregates across the **current cycle** (or all-time per match? **Current cycle + all-time total**: leaderboard displays total points earned in the match across cycles so a demo fan's score never vanishes mid-review when the 5-over loop rolls over, while per-over predictions remain uniquely scoped per `(match_id, cycle, user_id, innings, over_number)`!). We will record this cleanly in `DECISIONS.md` if approved.

---

## 4. API & WebSocket Contracts

### Required REST Endpoints (Tier 1)
| Method & Path | Auth | Request Body / Query | Success Response | Key Error Codes |
|---|---|---|---|---|
| `GET /api/health` | Public | — | `200 { "status": "ok" }` | — |
| `POST /api/auth/signup` | Public | `{ email, password, name }` | `201 { token, user: { id, email, name, role, createdAt } }` | `400`, `409` |
| `POST /api/auth/login` | Public | `{ email, password }` | `200 { token, user: { id, email, name, role, createdAt } }` | `400`, `401` |
| `GET /api/matches` | Public | — | `200 { matches: [...] }` (includes `demo`, live scorecard, current cycle/innings/over) | — |
| `GET /api/matches/:id/balls` | Public | `?since=<seq>` (default `0`) | `200 { balls: [...] }` (`seq > since`, `seq ASC`) | `400`, `404` |
| `POST /api/matches/:id/predictions` | Bearer (`fan`/`admin`) | `{ innings, over, bucket }` (`1`-indexed IPL; bucket ∈ `"0-5" \| "6-10" \| "11+"`) | `201 { prediction: {...} }` | `400`, `401`, `404`, `409` (locked/duplicate) |
| `GET /api/matches/:id/leaderboard` | Public | — | `200 { leaderboard: [{ rank, userId, name, points, exactHits, adjacentHits, totalPredictions }] }` | `404` |
| `POST /api/matches/:id/chat` | Bearer (`fan`/`admin`) | `{ text }` | `201 { message: { id, matchId, userId, userName, text, createdAt } }` | `400`, `401`, `404`, `422` (abuse), `429` (`Retry-After`) |
| `POST /api/matches/:id/ask` | Public (light RL) | `{ question }` | `200 { answer, sources, grounded, mode }` | `400`, `404`, `429` |
| `POST /api/matches/:id/simulate` | Bearer (`admin` only) | Optional `{ count?, action?: "ball"\|"start"\|"stop", outcome? }` | `200 { balls: [...], match: {...}, simulatorRunning }` | `400`, `401`, `403`, `404` |

### Additive Endpoints (UX, G2, B1)
| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/matches/:id` | Public | Full match detail incl. current scorecard, batter/bowler tables, active cycle innings summaries |
| `GET /api/matches/:id/chat?limit=50` | Public | Recent persisted chat messages (oldest-to-newest) |
| `GET /api/matches/:id/predictions/me` | Bearer | Authenticated user's predictions & points for the match |
| `GET /api/matches/:id/summaries` | Public | G2 innings summaries (3 highlights each) |
| `GET /api/push/public-key` | Public | B1 VAPID public key (if configured) |
| `POST /api/push/subscribe` | Public/Bearer | B1 save Web Push subscription for wicket alerts |
| `DELETE /api/push/subscribe` | Public/Bearer | B1 unsubscribe endpoint |

### WebSocket Contract (`/ws?matchId=<id>&since=<seq>`)
- Path: `/ws` on the same HTTP server port.
- Query params:
  - `matchId` (required; unknown match closes with code `4404` / reason `"Match not found"`).
  - `since` (optional non-negative integer; if omitted, streams live events only; if provided, replays every delivery with `seq > since` in `seq ASC` order before queued live events).
- Server → Client JSON envelopes:
  - `{"type":"ball","seq":42,"matchId":"demo","cycle":1,"innings":1,"over":1,"ballInOver":6,"isLegal":true,"batter":"...","bowler":"...","runsBat":4,"extrasType":null,"extrasRuns":0,"totalRuns":4,"isWicket":false,"scorecard":{...},"commentary":null,"emittedAt":1734780000000}`
  - `{"type":"commentary","matchId":"demo","seq":42,"commentary":"...","mode":"llm"}`
  - `{"type":"chat","matchId":"demo","message":{...}}`
  - `{"type":"leaderboard","matchId":"demo","leaderboard":[...]}`
  - `{"type":"innings_summary","matchId":"demo","summary":{...}}`
  - `{"type":"match_state","matchId":"demo","match":{...}}`
  - `{"type":"welcome","matchId":"demo","currentSeq":42,"replayingFrom":0}`

---

## 5. Folder Structure

```
Acciojob/
├── docs/                        # Original assignment docs (read-only)
├── shared/                      # @krikbuzz/shared (TS types, Zod schemas, scoring, predictions)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/ (index.ts, contracts.ts, scoring.ts, predictions.ts)
├── server/                      # @krikbuzz/server (Express, ws, pg, ioredis, AI, simulator, push)
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts, app.ts, config.ts
│   │   ├── db/ (pool.ts, migrate.ts, seed.ts, migrations/001_init.sql)
│   │   ├── auth/ (crypto.ts, jwt.ts)
│   │   ├── middleware/ (auth.ts, errorHandler.ts, rateLimit.ts)
│   │   ├── ai/ (provider.ts, commentary.ts, ask.ts, moderation.ts, summary.ts)
│   │   ├── services/ (matchService.ts, predictionService.ts, chatService.ts, pushService.ts, simulator.ts)
│   │   ├── realtime/ (hub.ts, pubsub.ts)
│   │   └── routes/ (health.ts, auth.ts, matches.ts, predictions.ts, chat.ts, ask.ts, push.ts)
│   └── test/ (unit/, contract/, load/, scale/)
├── client/                      # @krikbuzz/client (React + Vite + Tailwind CSS + PWA)
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── index.html
│   ├── public/ (manifest.webmanifest, sw.js, icons/)
│   └── src/ (main.tsx, App.tsx, index.css, api/, hooks/, components/, test/)
├── Dockerfile                   # Multi-stage build (shared + server + client static)
├── render.yaml                  # Free-tier Render Web Service blueprint
├── .env.example
├── .gitignore
├── package.json                 # npm workspaces root scripts
├── REQUIREMENTS.md
├── DECISIONS.md
├── PLAN.md
├── PROGRESS.md
├── DEMO.md                      # Deliverable: demo walkthrough script
└── EVALUATION.md                # Deliverable: checklist proof matrix
```

---

## 6. Testing Strategy

| Layer | Tooling | What It Covers |
|---|---|---|
| **Unit tests** | Vitest | Cricket scoring math (`wd`, `nb`, `b`, `lb`, wickets, run rate, overs `0.5→1.0`, 0-ball start, all-out, target chase); prediction bucket adjacency (`9` combos), lock logic & idempotency; `scrypt` hashing & JWT tamper/expiry; sliding-window `5/10s` rate limiter (fake timers); AI moderation pre-filter & `/ask` numeric/refusal guardrails; WS replay buffer ordering & deduplication; push payload formatting. |
| **Contract tests** | Vitest + Supertest + `ws` | Every single endpoint (`C-01`..`C-15`) against real Postgres test database (local Postgres 18 or `TEST_DATABASE_URL`): status codes, exact response shapes, auth `401`, RBAC `403`, duplicate/locked prediction `409` incl. concurrent `Promise.all`, chat rate limit `429` & moderation `422`, WS replay order & non-ball message separation. |
| **Realtime load & race test** | Vitest / Node `ws` script | **50 concurrent WS clients** on `demo` verifying **every ball reaches every client in <1000ms** (reporting min/p50/p95/max latency and 0 drops). Separate race test firing deliveries simultaneously while reconnecting clients request `?since=N` verifying exact gapless ordered union before live balls. |
| **2-instance scale test (G1)** | Node script (`ioredis` + 2 HTTP/WS instances) | Spawns instance A and instance B sharing `REDIS_URL`; asserts ball, chat, and leaderboard events emitted on A arrive on WS clients attached to B in <1s, and rate limit `5/10s` holds across A + B. *(Executes live when `REDIS_URL` is provided.)* |
| **Client & UX tests** | Vitest + Testing Library + Browser verification | Component rendering for loading, empty, error, XSS-safe chat, prediction lock states, voice fallback when `SpeechRecognition` is absent. Live mobile (`390×844`) and desktop (`1280×800`) verification in browser including offline reload (PWA) and keyboard focus/tab navigation. |
| **Clean-clone & strict evaluator** | Fresh git clone + separate subagent | Follow `README.md` step-by-step from clean clone; run a separate evaluator subagent given only `docs/` and the repo code to grade every checklist item `pass`/`partial`/`fail` with evidence. |

---

## 7. Milestones & Complete Requirement Mapping

Every single requirement ID from [REQUIREMENTS.md](REQUIREMENTS.md) (62 IDs) maps to exactly one primary milestone below.

| Milestone | Scope | Requirement IDs Covered | Exit / Verification Gate |
|---|---|---|---|
| **MS-0: Repo & Contracts Foundation** | Initialize fresh git repo, npm workspaces (`shared`, `server`, `client`), TS strict configs, `.env.example`, `.gitignore`, Zod contracts, pure scoring & prediction math, contract stubs/tests. | `A-06`, `E-06`, `C-14`, `M2-02`, `M2-03`, `M4-04` (pure math) | `npm run build` + unit tests for scoring, predictions, and schemas green. Committed. |
| **MS-1: Thin End-to-End Slice** | Postgres schema & migration runner, seed `demo` match + optional env admin, `GET /api/health`, `GET /api/matches`, `GET /api/matches/:id/balls`, minimal WS hub (`/ws?matchId&since`), bareball simulator (`demo`), minimal React scoreboard displaying live balls over WS. | `C-01`, `C-05`, `C-06`, `C-07`, `C-15`, `A-02`, `A-03`, `A-04`, `M2-01`, `M2-04` | Server restarts persist balls; simulator pushes ≥1 ball / 3s on `demo`; browser renders live updating score over WS. Committed. |
| **MS-2: Auth, Roles & Realtime Scale-Ready Hub** | Signup/login (`scrypt` + HS256 JWT), `fan`/`admin` middleware, `POST /api/matches/:id/simulate` (admin-only), hardened WS replay-then-live buffering + heartbeat + room isolation, 50-client <1s load & reconnect-race test. *(Priority: Realtime = 20 pts, Auth = 10 pts)* | `C-02`, `C-03`, `C-04`, `C-12`, `M1-01`, `M1-02`, `M1-03`, `M3-01`, `M3-02`, `M3-03`, `M3-04` | Auth/RBAC contract tests green; **50-client WS test passes <1s with 0 drops**; reconnect race test passes with 0 gaps/dupes. Committed. |
| **MS-3: Predictions & Live Leaderboard** | `POST /api/matches/:id/predictions` (IPL 1-indexed overs, server lock, DB unique constraint), idempotent over scoring (`10`/`3`/`0`), all-out scoring, `GET /api/matches/:id/leaderboard`, realtime WS leaderboard broadcast. *(Predictions = 15 pts)* | `C-08`, `C-09`, `M4-01`, `M4-02`, `M4-03`, `M4-04`, `M4-05` | Concurrent `Promise.all` yields 1×`201` + 4×`409`; full scoring matrix & over-lock tests green; leaderboard updates live over WS. Committed. |
| **MS-4: Fan Chat, Rate Limiting & AI Integration** | `GET/POST /api/matches/:id/chat`, sliding-window 5/10s rate limit (`429` + `Retry-After`), Gemini + Groq `LLMProvider` with timeout/failover, chat moderation (`422` pre-persist), async non-blocking 1-line ball commentary, DB-grounded `/api/matches/:id/ask` with numeric & refusal guardrails. *(AI = 18 pts, Chat = 10 pts)* | `C-10`, `C-11`, `C-13`, `A-05`, `M5-01`, `M5-02`, `M5-03`, `M5-04`, `M6-01`, `M6-02`, `M6-03`, `M6-04`, `M6-05` | Chat `422`/`429` & WS broadcast tests green; slow-LLM test proves zero live-feed blocking; `/ask` grounding & prompt-injection tests green. Committed. |
| **MS-5: Mobile-First UI & Product Quality** | Full polished React UI (mobile-first tabs + sticky scoreboard, desktop 2–3 column layout, feed, predictions, leaderboard, chat, Ask panel, auth modal, admin controls), loading/empty/error/reconnecting states, ARIA live regions, keyboard navigation, XSS-safe chat. | `A-01`, `M7-01`, `M7-02`, `M7-03` | Component tests pass; browser check at `390×844` and `1280×800` with keyboard walkthrough verified. Committed. |
| **MS-6: Good-to-Haves (`G1`, `G2`)** | `G1`: Redis pub/sub bridge (`ioredis` dual-client) + Redis-backed rate limit + graceful single-node fallback + 2-instance test script. `G2`: Automatic AI innings summary with 3 grounded highlights persisted, broadcast via WS, displayed in UI. | `G1-01`, `G1-02`, `G2-01` | Single-node mode verified; 2-instance Redis test passes (with `REDIS_URL`); innings summary triggers once per innings with 3 highlights. Committed. |
| **MS-7: Bonus Features (`B1`, `B2`, `B3`)** | `B1`: Web Push (VAPID) wicket notifications + in-app alert banner. `B2`: Offline PWA (`manifest.webmanifest`, icons, `sw.js`, offline scorecard/balls persistence + offline banner). `B3`: Voice "Ask the match" (`SpeechRecognition` + optional `speechSynthesis` + graceful fallback). *(+30 bonus pts)* | `B1-01`, `B2-01`, `B3-01` | Unit tests + browser offline reload + push trigger + voice UI check verified. Committed. |
| **MS-8: Cloud Deploy Packaging, Docs & Phase 4 Verification** | `Dockerfile` + `render.yaml` (single-origin HTTPS/WSS deploy), full contract & unit suite run, `README.md`, `EVALUATION.md`, `DEMO.md`, `PROGRESS.md`, clean-clone test, end-to-end running app walkthrough, independent strict evaluator subagent audit & gap fixes. | `E-01`, `E-02`, `E-03`, `E-04`, `E-05`, `E-07` | Clean clone runs per README; all fixable evaluator findings resolved; cloud deploy instructions ready for Neon + Upstash + Gemini/Groq + Koyeb/Render. Committed. |

---

## 8. Cloud Deployment Setup (Free Tier — $0)

When ready to share the live link, the app runs from a single Docker image with four free-tier services (zero credit card needed for Koyeb/Render + Neon + Upstash + Gemini/Groq):
1. **Database**: Create free **Neon** Postgres project → copy pooled/direct `DATABASE_URL` (SSL enabled automatically).
2. **Redis (G1)**: Create free **Upstash** Redis database → copy `REDIS_URL` (`rediss://...`).
3. **LLM**: Create free **Google AI Studio** key (`GEMINI_API_KEY`) and/or **Groq** key (`GROQ_API_KEY`).
4. **App Host**: Deploy repo `Dockerfile` to **Koyeb** (recommended: stays awake while active WS streams exist) or **Render** (`render.yaml`, 15m idle sleep). Set env vars from `.env.example`, including `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional generated `VAPID_*` keys for B1 push notifications.
5. **Local verification**: While cloud accounts are being set up, all build, contract, load, and browser tests run locally against the installed PostgreSQL 18 (or your Neon `DATABASE_URL` if you add it to `.env`).

---

## 9. Request for Approval

Please confirm you approve **PLAN.md** so I can begin **Phase 3 (Build)** starting with **MS-0** and **MS-1**. (If you already want to drop any free-tier env vars into a local `.env`—never paste secrets in chat—let me know; otherwise I'll build against local Postgres 18 with `.env.example` ready for Neon/Upstash/Gemini/Groq/Koyeb.)
