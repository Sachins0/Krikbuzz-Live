import type { Redis } from "ioredis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface SlidingWindowLimiter {
  check(key: string): Promise<RateLimitResult>;
}

/**
 * In-memory sliding window rate limiter (single-instance mode or tests).
 */
export class InMemoryRateLimiter implements SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async check(key: string): Promise<RateLimitResult> {
    const ts = this.now();
    const cutoff = ts - this.windowMs;
    const prev = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (prev.length === 0) {
      this.hits.delete(key);
    }

    if (prev.length >= this.maxRequests) {
      this.hits.set(key, prev);
      const oldest = prev[0];
      const retryMs = Math.max(100, oldest + this.windowMs - ts);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      };
    }

    prev.push(ts);
    this.hits.set(key, prev);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - prev.length),
      retryAfterSeconds: 0,
    };
  }
}

/**
 * Redis ZSET sliding window rate limiter (G1: shared across all server instances).
 * Atomic Lua script avoids race conditions under burst traffic.
 */
const REDIS_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if #oldest >= 2 then
    retryMs = math.max(100, (tonumber(oldest[2]) + window) - now)
  end
  return {0, 0, retryMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, limit - count - 1, 0}
`;

export class RedisRateLimiter implements SlidingWindowLimiter {
  private readonly fallback: InMemoryRateLimiter;
  private seq = 0;

  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {
    this.fallback = new InMemoryRateLimiter(maxRequests, windowMs);
  }

  async check(key: string): Promise<RateLimitResult> {
    try {
      const now = Date.now();
      const member = `${now}-${process.pid}-${++this.seq}-${Math.random().toString(36).slice(2, 8)}`;
      const res = (await this.redis.eval(
        REDIS_SLIDING_WINDOW_LUA,
        1,
        `${this.prefix}:${key}`,
        String(now),
        String(this.windowMs),
        String(this.maxRequests),
        member,
      )) as [number, number, number];

      const allowed = res[0] === 1;
      return {
        allowed,
        remaining: Math.max(0, Number(res[1])),
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(Number(res[2]) / 1000)),
      };
    } catch (err) {
      console.warn("[rateLimit] Redis unavailable, using local fallback:", (err as Error).message);
      return this.fallback.check(key);
    }
  }
}
