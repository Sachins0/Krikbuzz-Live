# Architecture — Krikbuzz Live

## What it does

Krikbuzz Live is a real-time cricket match centre: it stores ball-by-ball match state, streams updates to connected clients, and supports predictions, chat, grounded match Q&A, and optional AI commentary.

## System overview

```mermaid
flowchart LR
  Browser["React + Vite PWA"]
  Server["Node.js application"]
  API["REST API (/api/*)"]
  WS["WebSocket hub (/ws)"]
  Sim["Admin-controlled ball simulator"]
  AI["AI services"]
  DB[("PostgreSQL")]
  Redis[("Optional Redis")]
  Models["Gemini → Groq"]

  Browser -->|HTTPS| API
  Browser <-->|WSS| WS
  API --> Server
  WS --> Server
  Sim --> Server
  Server --> DB
  Server --> AI
  Server -. optional pub/sub .-> Redis
  AI --> DB
  AI -. configured requests .-> Models
```

In production the same Node server serves the built client, API, and WebSocket endpoint on one origin. Vite provides the separate client development server and proxies `/api` and `/ws` to the backend.

## Main request and event flows

- **A delivery:** the simulator or an authorized admin submits a delivery; the match service updates match state and inserts a ball transactionally with a strictly increasing per-match sequence. It publishes the ball event, then asynchronously generates optional commentary and innings summaries.
- **Reconnect/replay:** a client connects to `/ws?matchId=<id>&since=<seq>`. The hub replays stored balls after that sequence, buffers concurrent live events during replay, then transitions to live delivery.
- **Predictions:** the server validates the active over and persists one prediction per user, match, cycle, innings, and over. A database uniqueness constraint and transaction protect against duplicates and races; completed overs are scored idempotently.
- **Chat:** authenticated messages pass the rate limiter and deterministic/LLM moderation before persistence and broadcast.
- **Ask the Match:** the server builds a stats snapshot from persisted match state, uses an LLM when configured, and validates numeric claims against that snapshot. It uses a deterministic response when generation is disabled or fails.
- **Optional scaling:** Redis pub/sub and distributed rate limiting support multiple instances. Without Redis, the app uses an in-process bridge and limiter, suitable for a single instance.

## Data model

PostgreSQL tables are created by `server/src/db/migrations/001_init.sql`.

| Entity | Purpose and important constraints |
|---|---|
| `users` | Fan/admin accounts; unique email, scrypt password hash, role constraint. |
| `matches` | Match metadata and current engine state; `state_json` stores the active innings state, and `next_seq` allocates monotonic ball sequence numbers. |
| `balls` | One row per delivery, linked to a match; unique `(match_id, seq)`, score snapshot, optional commentary and mode. |
| `predictions` | User predictions by match/cycle/innings/over; unique key prevents duplicates; scoring fields record the result. |
| `chat_messages` | Persisted moderated messages linked to match and user. |
| `innings_summaries` | Generated/fallback summary and highlights; unique `(match_id, cycle, innings)`. |
| `push_subscriptions` | Web Push endpoint and subscription keys, optionally linked to a user and match. |

## Runtime and configuration

- `SIMULATOR_ENABLED` controls automatic simulator startup. It is off by default in production; an admin can start or stop it through the app controls or the existing simulate endpoint.
- `COMMENTARY_LLM_ENABLED` controls LLM-generated ball commentary. Deterministic commentary remains available when this is off. LLM-generated commentary requires enabling the setting in the server environment and restarting.
- `LLM_PROVIDER=auto` tries Gemini and then Groq, subject to provider configuration and cooldowns. Ask/moderation features are request-driven; innings summaries run when an innings ends.
- Render deployment uses the root `Dockerfile` and `render.yaml`. The free service can spin down after inactivity, so it is not a guarantee of uninterrupted WebSocket connections.

## Trade-offs

- **PostgreSQL as the source of truth:** durable sequence/replay, transactional scoring, and race-safe predictions; more setup than an in-memory demo.
- **One origin for web, API, and WebSockets:** simpler deployment and browser auth/realtime behavior; requires a long-running Node service rather than serverless request handlers.
- **Deterministic fallbacks:** feed and match Q&A remain useful without model availability or quota; fallback output is labeled instead of presented as generated AI.
- **Simulator opt-in in production:** avoids synthetic background traffic and unnecessary provider usage; the public demo only advances when an admin starts simulation or submits deliveries.
- **Optional Redis:** keeps local/single-instance setup straightforward; deployments needing cross-instance fan-out and shared rate limits must configure Redis.

