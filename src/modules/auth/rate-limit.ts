import { systemClock, type Clock } from "@/adapters/clock";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

/**
 * Rate limiting (AUTH-5, docs T1.6).
 *
 * Store choice: in-memory fixed-window counters. Dong v1 is a single
 * modular-monolith instance (constitution P9; pg-boss was chosen over Redis
 * in ADR-002 precisely to keep infrastructure minimal), so per-process
 * counters are sufficient and dependency-free. If the app ever scales to
 * multiple instances this must move to a shared store — the interface
 * (hit(key, limit, windowMs)) is the seam.
 */
export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly clock: Clock = systemClock) {}

  hit(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = this.clock.now().getTime();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAtMs <= now) {
      this.buckets.set(key, { count: 1, resetAtMs: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  /** Test hook / hygiene: drop all counters. */
  reset(): void {
    this.buckets.clear();
  }
}

export const rateLimiter = new FixedWindowRateLimiter();

/** Limits (Phase 1 brief + api-spec §Rate Limit → 429 RATE_LIMITED). */
export const RATE_LIMITS = {
  loginPerIp: { limit: 5, windowMs: 60 * 1000 },
  // Router auth (DEC-2026-11-18-A): the lookup reveals email-existence
  // by design, so it is throttled like login to blunt bulk probing.
  lookupPerIp: { limit: 5, windowMs: 60 * 1000 },
  registerPerIp: { limit: 3, windowMs: 60 * 60 * 1000 },
  linkPerEmail: { limit: 1, windowMs: 60 * 1000 },
  forgotPerIp: { limit: 3, windowMs: 60 * 60 * 1000 },
} as const;

/** Throws ApiError RATE_LIMITED (429, Retry-After header) when exceeded. */
export function enforceRateLimit(key: string, limit: number, windowMs: number): void {
  const result = rateLimiter.hit(key, limit, windowMs);
  if (!result.allowed) {
    throw new ApiError("RATE_LIMITED", t("errors.rateLimited"), 429, undefined, {
      "Retry-After": String(result.retryAfterSec),
    });
  }
}
