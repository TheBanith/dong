import { describe, expect, it } from "vitest";

import { FixedClock } from "@/adapters/clock";
import {
  classifyTokenRow,
  expiryFor,
  generateRawToken,
  hashToken,
  TOKEN_TTL_MS,
} from "@/modules/auth/tokens";

const T0 = new Date("2026-11-16T00:00:00.000Z");

describe("one-time token core", () => {
  it("generates unique, URL-safe raw tokens", () => {
    const a = generateRawToken();
    const b = generateRawToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a.length).toBeGreaterThanOrEqual(40);
  });

  it("hashes deterministically and never returns the raw token", () => {
    const raw = generateRawToken();
    expect(hashToken(raw)).toBe(hashToken(raw));
    expect(hashToken(raw)).not.toBe(raw);
    expect(hashToken(raw)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("has the specified TTLs: REGISTER 30min (DEC-2026-11-16-C), PASSWORD_RESET 1h, INVITE 7d", () => {
    expect(TOKEN_TTL_MS.REGISTER).toBe(30 * 60 * 1000);
    expect(TOKEN_TTL_MS.PASSWORD_RESET).toBe(60 * 60 * 1000);
    expect(TOKEN_TTL_MS.INVITE).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("computes expiry from the injected clock", () => {
    const clock = new FixedClock(T0);
    expect(expiryFor("PASSWORD_RESET", clock.now()).toISOString()).toBe("2026-11-16T01:00:00.000Z");
    expect(expiryFor("REGISTER", clock.now()).toISOString()).toBe("2026-11-16T00:30:00.000Z");
  });

  it("classifies token rows as ok / used / expired (FixedClock)", () => {
    const clock = new FixedClock(T0);
    const expiresAt = expiryFor("REGISTER", clock.now());
    expect(classifyTokenRow({ usedAt: null, expiresAt }, clock.now())).toBe("ok");
    expect(classifyTokenRow({ usedAt: T0, expiresAt }, clock.now())).toBe("used");
    clock.advance(TOKEN_TTL_MS.REGISTER + 1);
    expect(classifyTokenRow({ usedAt: null, expiresAt }, clock.now())).toBe("expired");
    // Used wins over expired: a consumed token reports TOKEN_USED.
    expect(classifyTokenRow({ usedAt: T0, expiresAt }, clock.now())).toBe("used");
  });
});
