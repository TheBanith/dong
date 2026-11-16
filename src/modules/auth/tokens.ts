import { createHash, randomBytes } from "node:crypto";

import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import { pool } from "@/db";
import { withPrivilegedTransaction } from "@/db/transactions";
import type { AuthTokenPurpose } from "@/db/schema";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

/**
 * One-time token service (ADR-001, AUTH-3).
 * Raw tokens are 32 random bytes (base64url); the database stores only the
 * SHA-256 hash. Tokens are single-use and scoped per purpose.
 *
 * TTLs: REGISTER 30 min (registration link), PASSWORD_RESET 1h, INVITE 7d.
 * The REGISTER TTL follows spec.md §5.1 / AUTH-3 (30 minutes) per the owner's
 * decision DEC-2026-11-16-C, which supersedes plan.md §5 (24h); Phase 1
 * initially shipped 24h — see PHASE1-REPORT.md conflicts.
 */
export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = {
  REGISTER: 30 * 60 * 1000,
  PASSWORD_RESET: 60 * 60 * 1000,
  INVITE: 7 * 24 * 60 * 60 * 1000,
};

export function generateRawToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function expiryFor(purpose: AuthTokenPurpose, now: Date): Date {
  return new Date(now.getTime() + TOKEN_TTL_MS[purpose]);
}

export type TokenRowState = "ok" | "used" | "expired";

/** Pure state classification — unit-tested with FixedClock. */
export function classifyTokenRow(
  row: { usedAt: Date | null; expiresAt: Date },
  now: Date,
): TokenRowState {
  if (row.usedAt) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "ok";
}

export interface IssuedToken {
  raw: string;
  id: string;
  expiresAt: Date;
}

interface IssueOptions {
  purpose: AuthTokenPurpose;
  userId?: string | null;
  email?: string | null;
  clock?: Clock;
  /** Run inside this transaction instead of opening a new one. */
  client?: PoolClient;
}

/**
 * Issue a token. Any still-unused token for the same (purpose, target) is
 * invalidated first, so only the newest link works.
 */
export async function issueToken(opts: IssueOptions): Promise<IssuedToken> {
  const clock = opts.clock ?? systemClock;
  const now = clock.now();
  const raw = generateRawToken();
  const tokenHash = hashToken(raw);
  const expiresAt = expiryFor(opts.purpose, now);

  const run = async (client: PoolClient): Promise<IssuedToken> => {
    await client.query(
      `UPDATE auth_tokens SET used_at = $1
        WHERE purpose = $2 AND used_at IS NULL
          AND (($3::uuid IS NOT NULL AND user_id = $3::uuid)
            OR ($4::text IS NOT NULL AND lower(email) = lower($4::text)))`,
      [now, opts.purpose, opts.userId ?? null, opts.email ?? null],
    );
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO auth_tokens (user_id, email, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [opts.userId ?? null, opts.email ?? null, opts.purpose, tokenHash, expiresAt],
    );
    return { raw, id: rows[0].id, expiresAt };
  };

  if (opts.client) return run(opts.client);
  return withPrivilegedTransaction(run);
}

export interface ConsumedToken {
  id: string;
  userId: string | null;
  email: string | null;
}

/**
 * Consume a token atomically: the UPDATE only matches an unused, unexpired
 * row, so a token can never be redeemed twice (even concurrently). On
 * failure the row is classified to produce TOKEN_USED / TOKEN_EXPIRED /
 * TOKEN_INVALID (api-spec error codes).
 */
export async function consumeToken(
  raw: string,
  purpose: AuthTokenPurpose,
  clock: Clock = systemClock,
): Promise<ConsumedToken> {
  const now = clock.now();
  const tokenHash = hashToken(raw);

  const { rows } = await pool.query<{
    id: string;
    user_id: string | null;
    email: string | null;
  }>(
    `UPDATE auth_tokens SET used_at = $1
      WHERE token_hash = $2 AND purpose = $3 AND used_at IS NULL AND expires_at > $1
      RETURNING id, user_id, email`,
    [now, tokenHash, purpose],
  );
  if (rows.length > 0) {
    return { id: rows[0].id, userId: rows[0].user_id, email: rows[0].email };
  }

  const { rows: existing } = await pool.query<{ used_at: Date | null; expires_at: Date }>(
    "SELECT used_at, expires_at FROM auth_tokens WHERE token_hash = $1 AND purpose = $2",
    [tokenHash, purpose],
  );
  if (existing.length === 0) {
    throw new ApiError("TOKEN_INVALID", t("errors.tokenInvalid"), 400);
  }
  const state = classifyTokenRow(
    { usedAt: existing[0].used_at, expiresAt: existing[0].expires_at },
    now,
  );
  if (state === "used") {
    throw new ApiError("TOKEN_USED", t("errors.tokenUsed"), 400);
  }
  throw new ApiError("TOKEN_EXPIRED", t("errors.tokenExpired"), 400);
}
