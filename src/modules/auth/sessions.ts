import { systemClock, type Clock } from "@/adapters/clock";
import { pool } from "@/db";

import { generateRawToken, hashToken } from "./tokens";

/**
 * Database sessions (ADR-001). The cookie carries the raw token; the DB
 * stores only its SHA-256 hash (api-spec general contract). Lifetime is
 * 30 days with sliding renewal: expiry is extended at most once per day
 * (when the last touch is older than 24h).
 */
export const SESSION_COOKIE_NAME = "dong_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface CreatedSession {
  rawToken: string;
  sessionId: string;
  expiresAt: Date;
}

export async function createSession(
  userId: string,
  meta: { userAgent?: string | null; ipAddress?: string | null } = {},
  clock: Clock = systemClock,
): Promise<CreatedSession> {
  const now = clock.now();
  const rawToken = generateRawToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, expires_at, last_seen_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, hashToken(rawToken), expiresAt, now, meta.userAgent ?? null, meta.ipAddress ?? null],
  );
  return { rawToken, sessionId: rows[0].id, expiresAt };
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  expiresAt: Date;
}

/**
 * Resolve a raw cookie token to a live session. Runs on the privileged
 * connection: session-by-token lookup is an auth-boundary operation that
 * happens before any user context exists (ADR-007 privileged path).
 * Expired sessions are deleted lazily.
 */
export async function resolveSession(
  rawToken: string,
  clock: Clock = systemClock,
): Promise<ResolvedSession | null> {
  const now = clock.now();
  const tokenHash = hashToken(rawToken);
  const { rows } = await pool.query<{
    id: string;
    user_id: string;
    expires_at: Date;
    last_seen_at: Date;
  }>("SELECT id, user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = $1", [
    tokenHash,
  ]);
  if (rows.length === 0) return null;
  const row = rows[0];

  if (row.expires_at.getTime() <= now.getTime()) {
    await pool.query("DELETE FROM sessions WHERE id = $1", [row.id]);
    return null;
  }

  let expiresAt = row.expires_at;
  // Sliding renewal, touched at most once per day.
  if (now.getTime() - row.last_seen_at.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
    expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await pool.query("UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE id = $1", [
      row.id,
      now,
      expiresAt,
    ]);
  }
  return { sessionId: row.id, userId: row.user_id, expiresAt };
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(rawToken)]);
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE id = $1", [sessionId]);
}

/** logout-all (AUTH-4): delete every session of the user. */
export async function revokeAllSessions(userId: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}
