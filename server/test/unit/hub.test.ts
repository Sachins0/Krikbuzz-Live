import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { BallDTO, WsServerMessage } from "@krikbuzz/shared";
import { MemoryPubSubBridge } from "../../src/realtime/pubsub.js";
import { ballDtoToWsMessage, RealtimeHub } from "../../src/realtime/hub.js";

function makeBall(matchId: string, seq: number): BallDTO {
  return {
    seq,
    matchId,
    cycle: 1,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    label: `${Math.floor((seq - 1) / 6)}.${((seq - 1) % 6) + 1}`,
    shortBadge: "1",
    isLegal: true,
    batter: "Batter A",
    nonStriker: "Batter B",
    bowler: "Bowler X",
    runsBat: 1,
    extrasType: null,
    extrasRuns: 0,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    commentary: null,
    commentaryMode: null,
    createdAt: new Date().toISOString(),
    scorecard: {
      innings: 1,
      battingTeam: "A",
      battingTeamShort: "AAA",
      bowlingTeam: "B",
      bowlingTeamShort: "BBB",
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
      runRate: 6,
      target: null,
      requiredRuns: null,
      requiredRunRate: null,
      currentOverNumber: Math.floor(seq / 6) + 1,
      currentOverDeliveries: seq % 6,
      currentOverRuns: seq % 6,
      striker: null,
      nonStriker: null,
      bowler: null,
      recentBalls: ["1"],
      status: "live",
      resultText: null,
      firstInningsScore: null,
    },
  };
}

describe("RealtimeHub replay-then-live buffering & room isolation", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("replays missed balls strictly in order with zero gaps or duplicates while live balls arrive mid-replay", async () => {
    const pubsub = new MemoryPubSubBridge();
    const store = new Map<string, BallDTO[]>([
      ["demo", [makeBall("demo", 1), makeBall("demo", 2), makeBall("demo", 3), makeBall("demo", 4)]],
      ["other", [makeBall("other", 1)]],
    ]);

    const hub = new RealtimeHub({
      pubsub,
      matchExists: async (id) => store.has(id),
      getCurrentSeq: async (id) => store.get(id)?.length ?? 0,
      getBallsSince: async (id, since) => {
        // Simulate slow DB read during which balls 5 and 6 are broadcast live!
        await new Promise((r) => setTimeout(r, 40));
        return (store.get(id) ?? []).filter((b) => b.seq > since);
      },
      heartbeatMs: 60_000,
    });

    const server = http.createServer();
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    cleanups.push(async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pubsub.close();
    });

    const received: WsServerMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
    ws.on("message", (raw) => received.push(JSON.parse(raw.toString()) as WsServerMessage));

    await new Promise<void>((resolve) => ws.on("open", () => resolve()));

    // Emit live balls 5 (duplicate overlap with DB) and 6 mid-replay, plus non-ball chat & other room ball
    setTimeout(() => {
      const b4 = makeBall("demo", 4);
      const b5 = makeBall("demo", 5);
      const b6 = makeBall("demo", 6);
      store.get("demo")!.push(b5, b6);
      void pubsub.publish("demo", ballDtoToWsMessage(b4)); // dup check!
      void pubsub.publish("demo", ballDtoToWsMessage(b5));
      void pubsub.publish("other", ballDtoToWsMessage(makeBall("other", 2))); // room isolation!
      void pubsub.publish("demo", {
        type: "chat",
        matchId: "demo",
        message: {
          id: "c1",
          matchId: "demo",
          userId: "u1",
          userName: "Fan",
          text: "Let's go!",
          moderationMode: "fallback",
          createdAt: new Date().toISOString(),
        },
      });
      void pubsub.publish("demo", ballDtoToWsMessage(b6));
    }, 10);

    await new Promise((r) => setTimeout(r, 150));
    ws.close();

    const balls = received.filter((m) => m.type === "ball").map((m) => (m as { seq: number }).seq);
    expect(balls).toEqual([2, 3, 4, 5, 6]); // Zero gaps, zero dupes, strictly increasing!
    expect(received.some((m) => m.type === "chat")).toBe(true);
    expect(received.every((m) => m.type === "welcome" || m.type === "error" || m.matchId === "demo")).toBe(true);
  });

  it("closes cleanly with 4404 for unknown matchId", async () => {
    const pubsub = new MemoryPubSubBridge();
    const hub = new RealtimeHub({
      pubsub,
      matchExists: async () => false,
      getCurrentSeq: async () => 0,
      getBallsSince: async () => [],
      heartbeatMs: 60_000,
    });
    const server = http.createServer();
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;

    cleanups.push(async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pubsub.close();
    });

    const closeCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=nope`);
      ws.on("close", (code) => resolve(code));
    });
    expect(closeCode).toBe(4404);
  });
});
