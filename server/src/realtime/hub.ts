import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import type { BallDTO, WsBallMessage, WsServerMessage } from "@krikbuzz/shared";
import type { PubSubBridge } from "./pubsub.js";

export interface HubDeps {
  pubsub: PubSubBridge;
  matchExists: (matchId: string) => Promise<boolean>;
  getCurrentSeq: (matchId: string) => Promise<number>;
  getBallsSince: (matchId: string, since: number) => Promise<BallDTO[]>;
  heartbeatMs?: number;
}

interface TrackedSocket {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  replaying: boolean;
  lastSentBallSeq: number;
  buffer: WsServerMessage[];
}

export function ballDtoToWsMessage(ball: BallDTO, emittedAt: number = Date.now()): WsBallMessage {
  return {
    type: "ball",
    ...ball,
    emittedAt,
  };
}

/**
 * WebSocket Hub serving `/ws?matchId=<id>&since=<seq>`.
 * Guarantees:
 * - Room isolation by `matchId`
 * - Gapless, duplicate-free replay-then-live delivery via per-socket buffer
 * - Fast single-pass JSON serialization for fan-out (50+ clients < 1s)
 * - Heartbeat ping/pong cleanup of dead sockets
 */
export class RealtimeHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<TrackedSocket>>();
  private readonly unsubscribePubSub: () => void;
  private readonly heartbeatTimer: ReturnType<typeof setInterval>;

  constructor(private readonly deps: HubDeps) {
    this.wss = new WebSocketServer({ noServer: true });
    this.unsubscribePubSub = deps.pubsub.subscribe(({ matchId, event }) => {
      this.broadcastLocal(matchId, event);
    });

    const interval = deps.heartbeatMs ?? 30_000;
    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), interval);
    this.heartbeatTimer.unref?.();
  }

  attach(server: HttpServer): void {
    server.on("upgrade", (req, socket, head) => {
      let url: URL;
      try {
        url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
        socket.destroy();
        return;
      }

      if (url.pathname !== "/ws") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.handleConnection(ws, url, req);
      });
    });
  }

  private async handleConnection(ws: WebSocket, url: URL, _req: IncomingMessage): Promise<void> {
    const matchId = (url.searchParams.get("matchId") ?? "").trim();
    const sinceParam = url.searchParams.get("since");

    if (!matchId) {
      this.safeSend(ws, JSON.stringify({
        type: "error",
        code: "MISSING_MATCH_ID",
        message: "Query parameter matchId is required",
      } satisfies WsServerMessage));
      ws.close(4400, "Missing matchId");
      return;
    }

    let since: number | null = null;
    if (sinceParam !== null && sinceParam !== "") {
      if (!/^\d+$/.test(sinceParam)) {
        this.safeSend(ws, JSON.stringify({
          type: "error",
          code: "INVALID_SINCE",
          message: "Query parameter since must be a non-negative integer",
        } satisfies WsServerMessage));
        ws.close(4400, "Invalid since");
        return;
      }
      since = Number(sinceParam);
    }

    let exists = false;
    try {
      exists = await this.deps.matchExists(matchId);
    } catch {
      ws.close(1011, "Database error");
      return;
    }

    if (!exists) {
      this.safeSend(ws, JSON.stringify({
        type: "error",
        code: "MATCH_NOT_FOUND",
        message: `Match '${matchId}' not found`,
      } satisfies WsServerMessage));
      ws.close(4404, "Match not found");
      return;
    }

    // Register socket into room BEFORE querying DB so any ball emitted mid-replay is buffered!
    const tracked: TrackedSocket = {
      ws,
      matchId,
      isAlive: true,
      replaying: since !== null,
      lastSentBallSeq: since ?? -1,
      buffer: [],
    };
    this.addToRoom(tracked);

    ws.on("pong", () => {
      tracked.isAlive = true;
    });
    ws.on("close", () => {
      this.removeFromRoom(tracked);
    });
    ws.on("error", () => {
      this.removeFromRoom(tracked);
    });

    try {
      const currentSeq = await this.deps.getCurrentSeq(matchId);
      if (ws.readyState !== WebSocket.OPEN) return;

      this.safeSend(
        ws,
        JSON.stringify({
          type: "welcome",
          matchId,
          currentSeq,
          replayingFrom: since,
        } satisfies WsServerMessage),
      );

      if (since !== null) {
        const missed = await this.deps.getBallsSince(matchId, since);
        if (ws.readyState !== WebSocket.OPEN) return;

        // Send all missed deliveries strictly ordered by seq ASC
        for (const ball of missed) {
          if (ball.seq > tracked.lastSentBallSeq) {
            this.safeSend(ws, JSON.stringify(ballDtoToWsMessage(ball, ball.emittedAt ?? Date.now())));
            tracked.lastSentBallSeq = ball.seq;
          }
        }

        // Flush live events queued during the async DB replay without duplicates or gaps
        const buffered = tracked.buffer.splice(0);
        buffered.sort((a, b) => {
          if (a.type === "ball" && b.type === "ball") return a.seq - b.seq;
          return 0;
        });

        for (const evt of buffered) {
          if (evt.type === "ball") {
            if (evt.seq > tracked.lastSentBallSeq) {
              this.safeSend(ws, JSON.stringify(evt));
              tracked.lastSentBallSeq = evt.seq;
            }
          } else {
            this.safeSend(ws, JSON.stringify(evt));
          }
        }
        tracked.replaying = false;
      }
    } catch (err) {
      console.error("[ws] Replay error:", err);
      ws.close(1011, "Replay failed");
    }
  }

  private addToRoom(tracked: TrackedSocket): void {
    let set = this.rooms.get(tracked.matchId);
    if (!set) {
      set = new Set();
      this.rooms.set(tracked.matchId, set);
    }
    set.add(tracked);
  }

  private removeFromRoom(tracked: TrackedSocket): void {
    const set = this.rooms.get(tracked.matchId);
    if (!set) return;
    set.delete(tracked);
    if (set.size === 0) {
      this.rooms.delete(tracked.matchId);
    }
  }

  /**
   * Broadcasts an event to every local WebSocket client subscribed to `matchId`.
   * Pre-serializes JSON once per event for high fan-out performance.
   */
  broadcastLocal(matchId: string, event: WsServerMessage): void {
    const set = this.rooms.get(matchId);
    if (!set || set.size === 0) return;

    const serialized = JSON.stringify(event);
    for (const tracked of set) {
      if (tracked.ws.readyState !== WebSocket.OPEN) {
        this.removeFromRoom(tracked);
        continue;
      }

      if (tracked.replaying) {
        tracked.buffer.push(event);
        continue;
      }

      if (event.type === "ball") {
        if (event.seq <= tracked.lastSentBallSeq) {
          continue;
        }
        tracked.lastSentBallSeq = event.seq;
      }

      this.safeSend(tracked.ws, serialized);
    }
  }

  private safeSend(ws: WebSocket, payload: string): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload, (err) => {
        if (err) {
          ws.terminate();
        }
      });
    }
  }

  private runHeartbeat(): void {
    for (const set of this.rooms.values()) {
      for (const tracked of set) {
        if (!tracked.isAlive) {
          this.removeFromRoom(tracked);
          tracked.ws.terminate();
          continue;
        }
        tracked.isAlive = false;
        if (tracked.ws.readyState === WebSocket.OPEN) {
          tracked.ws.ping();
        }
      }
    }
  }

  getClientCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.rooms.values()) total += set.size;
    return total;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.unsubscribePubSub();
    for (const set of this.rooms.values()) {
      for (const tracked of set) {
        tracked.ws.close(1001, "Server shutting down");
      }
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}
