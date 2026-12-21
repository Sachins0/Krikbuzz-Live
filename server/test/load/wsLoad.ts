/**
 * Load benchmark for M3-01 (20 pts):
 * Spawns 50 concurrent WebSocket clients subscribed to `demo`, emits balls,
 * and verifies every client receives every ball within 1000ms (0 drops).
 *
 * Usage:
 *   npm run test:load
 *   (or set WS_TARGET_URL=wss://your-app.koyeb.app/ws?matchId=demo to test live cloud!)
 */
import http from "node:http";
import WebSocket from "ws";
import type { BallDTO, WsBallMessage } from "@krikbuzz/shared";
import { MemoryPubSubBridge } from "../../src/realtime/pubsub.js";
import { ballDtoToWsMessage, RealtimeHub } from "../../src/realtime/hub.js";

const CLIENT_COUNT = Number(process.env.LOAD_CLIENTS ?? 50);
const BALL_COUNT = Number(process.env.LOAD_BALLS ?? 10);
const MAX_ALLOWED_MS = 1000;

function makeSampleBall(seq: number): BallDTO {
  return {
    seq,
    matchId: "demo",
    cycle: 1,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    label: `${Math.floor((seq - 1) / 6)}.${((seq - 1) % 6) + 1}`,
    shortBadge: String(seq % 6),
    isLegal: true,
    batter: "S. Yadav",
    nonStriker: "R. Sharma",
    bowler: "B. Kumar",
    runsBat: seq % 6,
    extrasType: null,
    extrasRuns: 0,
    totalRuns: seq % 6,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: null,
    commentaryMode: null,
    createdAt: new Date().toISOString(),
    scorecard: {
      innings: 1,
      battingTeam: "Mumbai Strikers",
      battingTeamShort: "MST",
      bowlingTeam: "Bengaluru Royals",
      bowlingTeamShort: "BRY",
      runs: seq * 2,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
      runRate: 12,
      target: null,
      requiredRuns: null,
      requiredRunRate: null,
      currentOverNumber: Math.floor(seq / 6) + 1,
      currentOverDeliveries: seq % 6,
      currentOverRuns: seq % 6,
      striker: null,
      nonStriker: null,
      bowler: null,
      recentBalls: ["1", "4"],
      status: "live",
      resultText: null,
      firstInningsScore: null,
    },
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function run(): Promise<void> {
  const externalUrl = process.env.WS_TARGET_URL;
  let wsUrl = externalUrl ?? "";
  let cleanup: (() => Promise<void>) | null = null;
  let pubsub: MemoryPubSubBridge | null = null;

  if (!externalUrl) {
    pubsub = new MemoryPubSubBridge();
    const hub = new RealtimeHub({
      pubsub,
      matchExists: async (id) => id === "demo",
      getCurrentSeq: async () => 0,
      getBallsSince: async () => [],
      heartbeatMs: 60_000,
    });
    const server = http.createServer();
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo`;
    cleanup = async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pubsub!.close();
    };
  }

  console.log(`[load] Connecting ${CLIENT_COUNT} concurrent WS clients to ${wsUrl} ...`);
  const latencies: number[] = [];
  const receivedPerClient: Set<number>[] = Array.from({ length: CLIENT_COUNT }, () => new Set());
  const sockets: WebSocket[] = [];

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        sockets.push(ws);
        ws.on("open", () => resolve());
        ws.on("error", reject);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; seq?: number; emittedAt?: number };
          if (msg.type === "ball" && typeof msg.seq === "number") {
            const receivedAt = Date.now();
            receivedPerClient[idx].add(msg.seq);
            if (typeof msg.emittedAt === "number") {
              latencies.push(Math.max(0, receivedAt - msg.emittedAt));
            }
          }
        });
      });
    }),
  );

  // Brief settle for welcome frames
  await new Promise((r) => setTimeout(r, 150));

  if (pubsub) {
    for (let seq = 1; seq <= BALL_COUNT; seq++) {
      const ballMsg: WsBallMessage = ballDtoToWsMessage(makeSampleBall(seq), Date.now());
      await pubsub.publish("demo", ballMsg);
      await new Promise((r) => setTimeout(r, 60));
    }
    await new Promise((r) => setTimeout(r, 300));
  } else {
    console.log(`[load] Listening for live balls from external server for 15s...`);
    await new Promise((r) => setTimeout(r, 15_000));
  }

  sockets.forEach((ws) => ws.close());
  if (cleanup) await cleanup();

  latencies.sort((a, b) => a - b);
  const expectedDeliveries = CLIENT_COUNT * (pubsub ? BALL_COUNT : Math.max(1, receivedPerClient[0].size));
  const actualDeliveries = receivedPerClient.reduce((sum, s) => sum + s.size, 0);
  const maxLatency = latencies[latencies.length - 1] ?? 0;

  console.log(
    JSON.stringify(
      {
        clients: CLIENT_COUNT,
        ballsExpectedPerClient: pubsub ? BALL_COUNT : receivedPerClient[0].size,
        totalDeliveriesReceived: actualDeliveries,
        totalDeliveriesExpected: expectedDeliveries,
        latencyMs: {
          min: latencies[0] ?? 0,
          p50: percentile(latencies, 50),
          p95: percentile(latencies, 95),
          max: maxLatency,
        },
        slaUnder1000ms: maxLatency < MAX_ALLOWED_MS,
      },
      null,
      2,
    ),
  );

  if (actualDeliveries < expectedDeliveries || maxLatency >= MAX_ALLOWED_MS) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("[load] Failed:", err);
  process.exit(1);
});
