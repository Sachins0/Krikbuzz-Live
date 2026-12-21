/**
 * G1 2-instance Redis pub/sub integration test:
 * Verifies events published on Server Instance A arrive on WebSocket clients connected
 * to Server Instance B via Upstash / Redis pub/sub within <1000ms.
 *
 * Requires REDIS_URL environment variable (e.g. from Upstash free tier).
 */
import http from "node:http";
import WebSocket from "ws";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BallDTO, WsServerMessage } from "@krikbuzz/shared";
import { createPubSubBridge } from "../../src/realtime/pubsub.js";
import { ballDtoToWsMessage, RealtimeHub } from "../../src/realtime/hub.js";
import { RedisRateLimiter } from "../../src/middleware/rateLimit.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function run(): Promise<void> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.error("[scale] REDIS_URL is not set. Add your Upstash Redis URL to .env to run G1 2-instance test.");
    process.exitCode = 1;
    return;
  }

  const pubsubA = await createPubSubBridge(redisUrl);
  const pubsubB = await createPubSubBridge(redisUrl);
  if (pubsubA.mode !== "redis" || pubsubB.mode !== "redis") {
    console.error("[scale] Failed to connect both instances to Redis.");
    await pubsubA.close();
    await pubsubB.close();
    process.exitCode = 1;
    return;
  }

  const makeHub = (ps: typeof pubsubA) =>
    new RealtimeHub({
      pubsub: ps,
      matchExists: async (id) => id === "demo",
      getCurrentSeq: async () => 0,
      getBallsSince: async () => [],
      heartbeatMs: 60_000,
    });

  const hubA = makeHub(pubsubA);
  const hubB = makeHub(pubsubB);
  const serverA = http.createServer();
  const serverB = http.createServer();
  hubA.attach(serverA);
  hubB.attach(serverB);

  await Promise.all([
    new Promise<void>((r) => serverA.listen(0, "127.0.0.1", () => r())),
    new Promise<void>((r) => serverB.listen(0, "127.0.0.1", () => r())),
  ]);
  const portB = (serverB.address() as { port: number }).port;

  const receivedOnB: WsServerMessage[] = [];
  const wsB = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=demo`);
  await new Promise<void>((resolve, reject) => {
    wsB.on("open", () => resolve());
    wsB.on("error", reject);
    wsB.on("message", (raw) => receivedOnB.push(JSON.parse(raw.toString()) as WsServerMessage));
  });

  await new Promise((r) => setTimeout(r, 200));

  const ball: BallDTO = {
    seq: 9001,
    matchId: "demo",
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    label: "0.1",
    shortBadge: "4",
    isLegal: true,
    batter: "S. Yadav",
    nonStriker: "R. Sharma",
    bowler: "B. Kumar",
    runsBat: 4,
    extrasType: null,
    extrasRuns: 0,
    totalRuns: 4,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: null,
    commentaryMode: null,
    createdAt: new Date().toISOString(),
    scorecard: {
      innings: 1,
      battingTeam: "MST",
      battingTeamShort: "MST",
      bowlingTeam: "BRY",
      bowlingTeamShort: "BRY",
      runs: 4,
      wickets: 0,
      legalBalls: 1,
      overs: "0.1",
      runRate: 24,
      target: null,
      requiredRuns: null,
      requiredRunRate: null,
      currentOverNumber: 1,
      currentOverDeliveries: 1,
      currentOverRuns: 4,
      striker: null,
      nonStriker: null,
      bowler: null,
      recentBalls: ["4"],
      status: "live",
      resultText: null,
      firstInningsScore: null,
    },
  };

  const emittedAt = Date.now();
  await pubsubA.publish("demo", ballDtoToWsMessage(ball, emittedAt));
  await new Promise((r) => setTimeout(r, 600));

  const receivedBall = receivedOnB.find((m) => m.type === "ball" && m.seq === 9001);
  const latencyMs = receivedBall ? Date.now() - emittedAt : -1;

  // Also test shared rate limiter across Instance A + Instance B (3 on A + 2 on B = 5 ok, 6th on B blocked!)
  const rlKey = `scale-test-${Date.now()}`;
  const limA = new RedisRateLimiter(pubsubA.commandClient!, "rl:scale-test", 5, 10_000);
  const limB = new RedisRateLimiter(pubsubB.commandClient!, "rl:scale-test", 5, 10_000);
  const results = [
    await limA.check(rlKey),
    await limA.check(rlKey),
    await limA.check(rlKey),
    await limB.check(rlKey),
    await limB.check(rlKey),
    await limB.check(rlKey), // should be blocked!
  ];
  const crossInstanceRateLimitOk =
    results.slice(0, 5).every((r) => r.allowed) && !results[5].allowed;

  wsB.close();
  await Promise.all([
    hubA.close(),
    hubB.close(),
    new Promise<void>((r) => serverA.close(() => r())),
    new Promise<void>((r) => serverB.close(() => r())),
    pubsubA.close(),
    pubsubB.close(),
  ]);

  console.log(
    JSON.stringify(
      {
        crossInstanceBallDelivered: Boolean(receivedBall),
        approxLatencyMs: latencyMs,
        crossInstanceRateLimitOk,
      },
      null,
      2,
    ),
  );

  if (!receivedBall || !crossInstanceRateLimitOk) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("[scale] Failed:", err);
  process.exit(1);
});
