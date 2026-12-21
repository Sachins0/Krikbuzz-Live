import { describe, expect, it } from "vitest";
import { InMemoryRateLimiter } from "../../src/middleware/rateLimit.js";

describe("InMemoryRateLimiter (5 messages / 10 seconds)", () => {
  it("allows 5 messages, blocks 6th with Retry-After, and recovers after window elapses", async () => {
    let now = 1_000_000;
    const limiter = new InMemoryRateLimiter(5, 10_000, () => now);

    for (let i = 0; i < 5; i++) {
      const r = await limiter.check("user-1");
      expect(r.allowed).toBe(true);
      expect(r.remaining).toBe(4 - i);
      now += 200;
    }

    const blocked = await limiter.check("user-1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(10);

    // Other users are unaffected
    const other = await limiter.check("user-2");
    expect(other.allowed).toBe(true);

    // Advance past 10s window from the first hit
    now += 9_100;
    const recovered = await limiter.check("user-1");
    expect(recovered.allowed).toBe(true);
  });
});
