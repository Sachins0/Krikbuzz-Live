import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import type { WsServerMessage } from "@krikbuzz/shared";

export interface PubSubPayload {
  matchId: string;
  event: WsServerMessage;
}

export interface PubSubBridge {
  readonly mode: "redis" | "memory";
  readonly commandClient: Redis | null;
  publish(matchId: string, event: WsServerMessage): Promise<void>;
  subscribe(handler: (payload: PubSubPayload) => void): () => void;
  close(): Promise<void>;
}

const CHANNEL_NAME = "krikbuzz:events:v1";

/**
 * Single-instance fallback bridge using Node EventEmitter.
 */
export class MemoryPubSubBridge implements PubSubBridge {
  readonly mode = "memory" as const;
  readonly commandClient = null;
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  async publish(matchId: string, event: WsServerMessage): Promise<void> {
    this.emitter.emit("message", { matchId, event } satisfies PubSubPayload);
  }

  subscribe(handler: (payload: PubSubPayload) => void): () => void {
    this.emitter.on("message", handler);
    return () => {
      this.emitter.off("message", handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

/**
 * Redis Pub/Sub bridge (G1: scales WebSocket hub across N instances).
 * Uses two dedicated `ioredis` TCP connections as required by Redis & Upstash.
 */
export class RedisPubSubBridge implements PubSubBridge {
  readonly mode = "redis" as const;
  readonly commandClient: Redis;
  private readonly subscriber: Redis;
  private readonly handlers = new Set<(payload: PubSubPayload) => void>();

  private constructor(publisher: Redis, subscriber: Redis) {
    this.commandClient = publisher;
    this.subscriber = subscriber;

    this.subscriber.on("message", (channel: string, raw: string) => {
      if (channel !== CHANNEL_NAME) return;
      try {
        const parsed = JSON.parse(raw) as PubSubPayload;
        if (!parsed?.matchId || !parsed?.event) return;
        for (const handler of this.handlers) {
          handler(parsed);
        }
      } catch (err) {
        console.warn("[pubsub] Failed to parse Redis message:", (err as Error).message);
      }
    });
  }

  static async create(redisUrl: string): Promise<RedisPubSubBridge> {
    const tlsOptions = redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined;
    const opts = {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      tls: tlsOptions,
      lazyConnect: true,
      retryStrategy: (times: number) => Math.min(times * 200, 3000),
    };

    const publisher = new Redis(redisUrl, opts);
    const subscriber = new Redis(redisUrl, opts);

    publisher.on("error", (err: Error) => {
      console.warn("[redis:pub] error:", err.message);
    });
    subscriber.on("error", (err: Error) => {
      console.warn("[redis:sub] error:", err.message);
    });

    await Promise.all([publisher.connect(), subscriber.connect()]);
    await subscriber.subscribe(CHANNEL_NAME);

    return new RedisPubSubBridge(publisher, subscriber);
  }

  async publish(matchId: string, event: WsServerMessage): Promise<void> {
    const payload = JSON.stringify({ matchId, event } satisfies PubSubPayload);
    await this.commandClient.publish(CHANNEL_NAME, payload);
  }

  subscribe(handler: (payload: PubSubPayload) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled([
      this.subscriber.unsubscribe(CHANNEL_NAME),
      this.subscriber.quit(),
      this.commandClient.quit(),
    ]);
  }
}

export async function createPubSubBridge(redisUrl?: string): Promise<PubSubBridge> {
  if (!redisUrl) {
    return new MemoryPubSubBridge();
  }
  try {
    const bridge = await RedisPubSubBridge.create(redisUrl);
    console.log("[pubsub] Connected to Redis pub/sub");
    return bridge;
  } catch (err) {
    console.error("[pubsub] Redis connection failed, falling back to single-instance mode:", (err as Error).message);
    return new MemoryPubSubBridge();
  }
}
