-- Krikbuzz Live initial schema (idempotent)
-- Works on PostgreSQL 15+ (Neon, Supabase, local Postgres 18)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Users (fan / admin)
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Matches (always includes id = 'demo')
CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  short_title       TEXT NOT NULL,
  team_a            TEXT NOT NULL,
  team_b            TEXT NOT NULL,
  team_a_short      TEXT NOT NULL,
  team_b_short      TEXT NOT NULL,
  venue             TEXT NOT NULL,
  overs_per_innings INT  NOT NULL DEFAULT 5 CHECK (overs_per_innings BETWEEN 1 AND 50),
  status            TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('upcoming', 'live', 'innings_break', 'completed')),
  current_cycle     INT  NOT NULL DEFAULT 1,
  current_innings   INT  NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  next_seq          BIGINT NOT NULL DEFAULT 1,
  is_demo           BOOLEAN NOT NULL DEFAULT FALSE,
  loop_forever      BOOLEAN NOT NULL DEFAULT FALSE,
  toss_summary      TEXT NOT NULL DEFAULT '',
  state_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Balls (every delivery, strictly monotonic seq per match across cycles)
CREATE TABLE IF NOT EXISTS balls (
  id               BIGSERIAL PRIMARY KEY,
  match_id         TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq              BIGINT NOT NULL,
  cycle            INT NOT NULL,
  innings          INT NOT NULL CHECK (innings IN (1, 2)),
  over_number      INT NOT NULL CHECK (over_number >= 1), -- 1-indexed IPL convention
  ball_in_over     INT NOT NULL CHECK (ball_in_over >= 0),
  label            TEXT NOT NULL,
  short_badge      TEXT NOT NULL,
  is_legal         BOOLEAN NOT NULL,
  batter           TEXT NOT NULL,
  non_striker      TEXT NOT NULL,
  bowler           TEXT NOT NULL,
  runs_bat         INT NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  extras_type      TEXT CHECK (extras_type IN ('wd', 'nb', 'b', 'lb')),
  extras_runs      INT NOT NULL DEFAULT 0 CHECK (extras_runs >= 0),
  total_runs       INT NOT NULL CHECK (total_runs >= 0),
  is_wicket        BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type      TEXT,
  dismissed_batter TEXT,
  score_snapshot   JSONB NOT NULL,
  commentary       TEXT,
  commentary_mode  TEXT CHECK (commentary_mode IN ('llm', 'fallback')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_innings_over ON balls (match_id, cycle, innings, over_number);

-- Predictions (one per fan per match/cycle/innings/over)
CREATE TABLE IF NOT EXISTS predictions (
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
CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions (match_id, user_id);
CREATE INDEX IF NOT EXISTS idx_predictions_unscored ON predictions (match_id, cycle, innings, over_number) WHERE scored_at IS NULL;

-- Fan Chat
CREATE TABLE IF NOT EXISTS chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id        TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name       TEXT NOT NULL,
  text            TEXT NOT NULL,
  moderation_mode TEXT NOT NULL DEFAULT 'llm' CHECK (moderation_mode IN ('llm', 'fallback')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at DESC);

-- G2: AI Innings Summaries (exactly one per cycle+innings)
CREATE TABLE IF NOT EXISTS innings_summaries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle        INT NOT NULL,
  innings      INT NOT NULL CHECK (innings IN (1, 2)),
  team_name    TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  highlights   JSONB NOT NULL,
  mode         TEXT NOT NULL CHECK (mode IN ('llm', 'fallback')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, cycle, innings)
);

-- B1: Web Push Subscriptions (wickets)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  match_id   TEXT REFERENCES matches(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
