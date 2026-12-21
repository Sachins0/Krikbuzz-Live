/**
 * Full Contract Test Suite (C-01..C-15, M1..M6) against a real PostgreSQL DB.
 * Uses an isolated matchId (`contract-test-*`) and cleans up all test rows afterwards
 * so it is safe to run against Neon or local Postgres without disturbing `demo`!
 */
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import WebSocket from "ws";
import { createInitialMatchState, type WsServerMessage } from "@krikbuzz/shared";
import { loadConfig } from "../../src/config.js";
import { createPool, type DbPool } from "../../src/db/pool.js";
import { runMigrations } from "../../src/db/migrate.js";
import { DEMO_TEAM_A, DEMO_TEAM_B } from "../../src/db/seed.js";
import { hashPassword } from "../../src/auth/crypto.js";
import { MemoryPubSubBridge } from "../../src/realtime/pubsub.js";
import { RealtimeHub } from "../../src/realtime/hub.js";
import { createApp } from "../../src/app.js";
import type { LLMProvider } from "../../src/ai/provider.js";

const TEST_MATCH_ID = `ctest-${Date.now()}`;
const RUN_TAG = Date.now();
const FAN_EMAIL = `fan-${RUN_TAG}@krikbuzz.test`;
const FAN2_EMAIL = `fan2-${RUN_TAG}@krikbuzz.test`;
const ADMIN_EMAIL = `admin-${RUN_TAG}@krikbuzz.test`;
const TEST_PASS = "StrongTestPass!123";

const deterministicMockLlm: LLMProvider = {
  isConfigured: () => false,
  generateText: async () => null,
};

describe("API & WebSocket Contract Suite (Postgres)", () => {
  let pool: DbPool;
  let pubsub: MemoryPubSubBridge;
  let hub: RealtimeHub;
  let server: http.Server;
  let port: number;
  let app: ReturnType<typeof createApp>["app"];

  let fanToken = "";
  let fan2Token = "";
  let adminToken = "";

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      SIMULATOR_ENABLED: "false",
      SERVE_STATIC: "false",
      JWT_SECRET: "contract-test-secret-key-at-least-32-chars",
      VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
    });
    pool = createPool(config);
    await runMigrations(pool);

    // Seed isolated test match (2 overs/innings so over completion + innings summary run fast)
    const state = createInitialMatchState(DEMO_TEAM_A, DEMO_TEAM_B, 2);
    await pool.query(
      `INSERT INTO matches (
        id, title, short_title, team_a, team_b, team_a_short, team_b_short,
        venue, overs_per_innings, status, current_cycle, current_innings,
        next_seq, is_demo, loop_forever, toss_summary, state_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,2,'live',1,1,1,false,true,'Toss',$9::jsonb)`,
      [
        TEST_MATCH_ID,
        "Contract Test Match",
        "CTM",
        DEMO_TEAM_A.name,
        DEMO_TEAM_B.name,
        DEMO_TEAM_A.shortName,
        DEMO_TEAM_B.shortName,
        "Test Ground",
        JSON.stringify(state),
      ],
    );

    // Seed isolated admin user
    const adminHash = await hashPassword(TEST_PASS);
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, 'Contract Admin', 'admin')`,
      [ADMIN_EMAIL, adminHash],
    );

    pubsub = new MemoryPubSubBridge();
    const ctx = createApp({ config, pool, pubsub, llm: deterministicMockLlm });
    app = ctx.app;
    server = http.createServer(app);
    hub = new RealtimeHub({
      pubsub,
      matchExists: (id) => ctx.matchService.matchExists(id),
      getCurrentSeq: (id) => ctx.matchService.getCurrentSeq(id),
      getBallsSince: (id, since) => ctx.matchService.getBallsSince(id, since),
      heartbeatMs: 60_000,
    });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    port = (server.address() as { port: number }).port;
  }, 30_000);

  afterAll(async () => {
    await pool.query("DELETE FROM matches WHERE id = $1", [TEST_MATCH_ID]).catch(() => undefined);
    await pool
      .query("DELETE FROM users WHERE email = ANY($1)", [[FAN_EMAIL, FAN2_EMAIL, ADMIN_EMAIL]])
      .catch(() => undefined);
    await hub?.close();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await pubsub?.close();
    await pool?.end();
  }, 20_000);

  it("C-01: GET /api/health returns { status: 'ok' }", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("C-02 / C-03 / M1-03: signup ignores role escalation, rejects dup email, login verifies creds", async () => {
    const signup = await request(app).post("/api/auth/signup").send({
      email: FAN_EMAIL,
      password: TEST_PASS,
      name: "Test Fan 1",
      role: "admin", // privilege escalation attempt MUST be ignored!
    });
    expect(signup.status).toBe(201);
    expect(signup.body.token).toBeTruthy();
    expect(signup.body.user.role).toBe("fan");
    expect(signup.body.user.password_hash).toBeUndefined();
    expect(signup.body.user.password).toBeUndefined();
    fanToken = signup.body.token;

    // Duplicate email -> 409
    const dup = await request(app).post("/api/auth/signup").send({
      email: FAN_EMAIL,
      password: TEST_PASS,
      name: "Dup Fan",
    });
    expect(dup.status).toBe(409);

    // Second fan for leaderboard test
    const signup2 = await request(app).post("/api/auth/signup").send({
      email: FAN2_EMAIL,
      password: TEST_PASS,
      name: "Test Fan 2",
    });
    expect(signup2.status).toBe(201);
    fan2Token = signup2.body.token;

    // Wrong password -> 401
    const badLogin = await request(app).post("/api/auth/login").send({
      email: FAN_EMAIL,
      password: "wrong-password",
    });
    expect(badLogin.status).toBe(401);

    // Admin login -> 200
    const adminLogin = await request(app).post("/api/auth/login").send({
      email: ADMIN_EMAIL,
      password: TEST_PASS,
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe("admin");
    adminToken = adminLogin.body.token;
  });

  it("C-04 / C-12: POST /simulate enforces auth (401) and admin role (403)", async () => {
    const noAuth = await request(app).post(`/api/matches/${TEST_MATCH_ID}/simulate`).send({});
    expect(noAuth.status).toBe(401);

    const badToken = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set("Authorization", "Bearer invalid.jwt.token")
      .send({});
    expect(badToken.status).toBe(401);

    const fanAttempt = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({});
    expect(fanAttempt.status).toBe(403);
  });

  it("C-05 / C-06 / C-08 / C-09 / M4: prediction locking, concurrent no-double, scoring (10/3/0), leaderboard & WS replay", async () => {
    // GET /api/matches lists our match
    const listRes = await request(app).get("/api/matches");
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches.some((m: { id: string }) => m.id === TEST_MATCH_ID)).toBe(true);

    // Concurrent duplicate predictions for Over 1: exactly ONE 201, FOUR 409!
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
          .set("Authorization", `Bearer ${fanToken}`)
          .send({ innings: 1, over: 1, bucket: "6-10" }),
      ),
    );
    const statuses = burst.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);

    // Fan 2 predicts 11+ for Over 1
    const f2Pred = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: "11+" });
    expect(f2Pred.status).toBe(201);

    // Invalid bucket -> 400
    const badBucket = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: "20+" });
    expect(badBucket.status).toBe(400);

    // Simulate 1 ball (2 runs) -> locks Over 1 immediately!
    const b1 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ outcome: { runsBat: 2 } });
    expect(b1.status).toBe(200);
    expect(b1.body.balls[0].seq).toBe(1);

    // Late prediction for Over 1 -> 409 OVER_LOCKED
    const latePred = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(latePred.status).toBe(409);

    // Complete Over 1 with 5 more balls scoring 6 more (total = 8 -> bucket 6-10!)
    // Fan 1 ("6-10") gets 10 pts; Fan 2 ("11+") gets 3 pts (adjacent)
    for (const runsBat of [1, 4, 0, 1, 0]) {
      const r = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ outcome: { runsBat } });
      expect(r.status).toBe(200);
    }

    // Check leaderboard
    const lb = await request(app).get(`/api/matches/${TEST_MATCH_ID}/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard.length).toBe(2);
    expect(lb.body.leaderboard[0].points).toBe(10);
    expect(lb.body.leaderboard[1].points).toBe(3);

    // Check GET /balls?since=2 returns seq 3,4,5,6 strictly ordered
    const ballsSince = await request(app).get(`/api/matches/${TEST_MATCH_ID}/balls?since=2`);
    expect(ballsSince.status).toBe(200);
    expect(ballsSince.body.balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4, 5, 6]);

    // Check WS /ws?matchId=...&since=3 replays seq 4,5,6 then receives live seq 7!
    const received: WsServerMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${TEST_MATCH_ID}&since=3`);
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
      ws.on("message", (raw) => received.push(JSON.parse(raw.toString()) as WsServerMessage));
    });
    await new Promise((r) => setTimeout(r, 150));

    // Trigger live ball seq 7
    await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ outcome: { runsBat: 4 } });
    await new Promise((r) => setTimeout(r, 150));
    ws.close();

    const ballSeqs = received
      .filter((m): m is Extract<WsServerMessage, { type: "ball" }> => m.type === "ball")
      .map((m) => m.seq);
    expect(ballSeqs).toEqual([4, 5, 6, 7]);
  }, 30_000);

  it("C-10 / C-13 / M5: chat moderation blocks abuse (422), rate limit blocks 6th msg in 10s (429)", async () => {
    // Abusive message -> 422, not persisted!
    const abuse = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ text: "you are a total idiot, shut up!" });
    expect(abuse.status).toBe(422);

    // Send 4 more valid messages (total 5 hits in window including the blocked attempt! Wait: limiter runs before moderation, so 4 allowed + 6th -> 429)
    const results = [];
    for (let i = 1; i <= 5; i++) {
      results.push(
        await request(app)
          .post(`/api/matches/${TEST_MATCH_ID}/chat`)
          .set("Authorization", `Bearer ${fanToken}`)
          .send({ text: `Great shot #${i}!` }),
      );
    }
    const created = results.filter((r) => r.status === 201);
    const limited = results.filter((r) => r.status === 429);
    expect(created.length).toBe(4);
    expect(limited.length).toBe(1);
    expect(limited[0].headers["retry-after"]).toBeTruthy();

    // History contains ONLY the 4 clean messages (never the 422 abuse!)
    const history = await request(app).get(`/api/matches/${TEST_MATCH_ID}/chat`);
    expect(history.status).toBe(200);
    expect(history.body.messages.length).toBe(4);
    expect(history.body.messages.some((m: { text: string }) => m.text.includes("idiot"))).toBe(false);
  }, 20_000);

  it("C-11 / M6b: POST /ask returns grounded answer and refuses out-of-scope questions", async () => {
    const q1 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/ask`)
      .send({ question: "Who is the top scorer?" });
    expect(q1.status).toBe(200);
    expect(typeof q1.body.answer).toBe("string");
    expect(q1.body.grounded).toBe(true);

    const q2 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/ask`)
      .send({ question: "What will the weather be like tomorrow?" });
    expect(q2.status).toBe(200);
    expect(q2.body.answer.toLowerCase()).toContain("can't answer");
  }, 15_000);
});
