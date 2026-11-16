import { describe, expect, it } from "vitest";

import { FixedClock } from "@/adapters/clock";
import { FixedWindowRateLimiter } from "@/modules/auth/rate-limit";

describe("FixedWindowRateLimiter", () => {
  it("allows up to the limit, then blocks with a positive Retry-After", () => {
    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    const limiter = new FixedWindowRateLimiter(clock);
    for (let i = 0; i < 5; i++) {
      expect(limiter.hit("login:ip:1.2.3.4", 5, 60_000).allowed).toBe(true);
    }
    const blocked = limiter.hit("login:ip:1.2.3.4", 5, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(60);
  });

  it("tracks keys independently and resets after the window", () => {
    const clock = new FixedClock(new Date("2026-11-16T00:00:00Z"));
    const limiter = new FixedWindowRateLimiter(clock);
    expect(limiter.hit("a", 1, 60_000).allowed).toBe(true);
    expect(limiter.hit("a", 1, 60_000).allowed).toBe(false);
    expect(limiter.hit("b", 1, 60_000).allowed).toBe(true);
    clock.advance(60_001);
    expect(limiter.hit("a", 1, 60_000).allowed).toBe(true);
  });
});
