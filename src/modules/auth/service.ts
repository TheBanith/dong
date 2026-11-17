import { systemClock, type Clock } from "@/adapters/clock";
import { passwordResetEmail } from "@/adapters/email/templates";
import { pool } from "@/db";
import { withPrivilegedTransaction, withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { enqueueEmail } from "@/jobs/email-outbox";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { hashPassword, verifyPassword } from "./passwords";
import { createSession, revokeAllSessions, type CreatedSession } from "./sessions";
import { consumeToken, issueToken } from "./tokens";
import { normalizeEmail } from "./validation";

/**
 * Auth domain service (ADR-001). Route handlers stay thin; all flows live
 * here. Lookups that happen before a user context exists (by email, by
 * token) run on the privileged connection (ADR-007); reads for a known user
 * (`getMe`) run inside a user transaction on the RLS-scoped runtime role.
 */

export interface PublicUser {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: Date;
}

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function toPublicUser(row: {
  id: string;
  email: string;
  display_name: string;
  created_at: Date;
}): PublicUser {
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    created_at: row.created_at.toISOString(),
  };
}

async function findUserByEmail(email: string): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>(
    "SELECT id, email, display_name, password_hash, created_at FROM users WHERE lower(email) = $1",
    [normalizeEmail(email)],
  );
  return rows[0] ?? null;
}

/**
 * POST /auth/lookup — the router-auth entry point (DEC-2026-11-18-A):
 * reports whether an account exists for the email, so the UI can route
 * to login (exists) or create-account (not). Email-existence is public
 * BY DESIGN under that decision — the old anti-enumeration registration
 * behaviour was retired with the email-link flow.
 */
export async function lookupEmail(emailRaw: string): Promise<{ exists: boolean }> {
  const user = await findUserByEmail(emailRaw);
  return { exists: user !== null };
}

/**
 * POST /auth/register — immediate registration (DEC-2026-11-18-A): the
 * account is created at once and a session starts; NO verification
 * email is sent, so `email_verified_at` stays NULL. An existing email
 * is a 409 EMAIL_TAKEN, which the UI maps to the login step.
 */
export async function registerUser(
  input: { email: string; displayName: string; password: string },
  meta: { userAgent?: string | null; ipAddress?: string | null } = {},
  clock: Clock = systemClock,
): Promise<{ user: PublicUser; session: CreatedSession }> {
  const email = normalizeEmail(input.email);
  const existing = await findUserByEmail(email);
  if (existing) throw new ApiError("EMAIL_TAKEN", t("errors.emailTaken"), 409);

  const passwordHash = await hashPassword(input.password);
  let row: { id: string; email: string; display_name: string; created_at: Date };
  try {
    const { rows } = await pool.query<{
      id: string;
      email: string;
      display_name: string;
      created_at: Date;
    }>(
      `INSERT INTO users (email, password_hash, display_name)
       VALUES ($1, $2, $3) RETURNING id, email, display_name, created_at`,
      [email, passwordHash, input.displayName],
    );
    row = rows[0];
  } catch (err) {
    // Defence in depth (P5): the unique index on lower(email) turns a
    // lost registration race into the same EMAIL_TAKEN the pre-check
    // would have produced.
    if ((err as { code?: string }).code === "23505") {
      throw new ApiError("EMAIL_TAKEN", t("errors.emailTaken"), 409);
    }
    throw err;
  }
  const user = toPublicUser(row);
  const session = await createSession(user.id, meta, clock);
  logger.info("registration completed", { user_id: user.id });
  return { user, session };
}

let dummyHashPromise: Promise<string> | null = null;

/**
 * POST /auth/login — generic INVALID_CREDENTIALS for both unknown email and
 * wrong password (and a dummy verify to blunt the timing difference).
 */
export async function login(
  input: { email: string; password: string },
  meta: { userAgent?: string | null; ipAddress?: string | null } = {},
  clock: Clock = systemClock,
): Promise<{ user: PublicUser; session: CreatedSession }> {
  const user = await findUserByEmail(input.email);
  if (!user) {
    dummyHashPromise ??= hashPassword("timing-equalization-dummy");
    await verifyPassword(await dummyHashPromise, input.password).catch(() => false);
    throw new ApiError("INVALID_CREDENTIALS", t("errors.invalidCredentials"), 401);
  }
  const ok = await verifyPassword(user.password_hash, input.password);
  if (!ok) {
    throw new ApiError("INVALID_CREDENTIALS", t("errors.invalidCredentials"), 401);
  }
  const session = await createSession(user.id, meta, clock);
  logger.info("login succeeded", { user_id: user.id });
  return { user: toPublicUser(user), session };
}

/**
 * POST /auth/password/forgot — ALWAYS succeeds identically (anti-enumeration).
 * Sends a reset link only when the account exists.
 */
export async function requestPasswordReset(
  emailRaw: string,
  clock: Clock = systemClock,
): Promise<void> {
  const email = normalizeEmail(emailRaw);
  const user = await findUserByEmail(email);
  if (!user) {
    logger.info("password reset requested for unknown email; no link sent");
    return;
  }
  await withPrivilegedTransaction(async (client) => {
    const issued = await issueToken({ purpose: "PASSWORD_RESET", userId: user.id, clock, client });
    const link = `${appBaseUrl()}/reset-password?token=${encodeURIComponent(issued.raw)}`;
    await enqueueEmail(client, passwordResetEmail(email, link));
  });
  logger.info("password reset link queued", { user_id: user.id });
}

/**
 * POST /auth/password/reset — consumes the token, sets the new password and
 * revokes ALL existing sessions of the user (a reset may mean compromise).
 */
export async function resetPassword(
  input: { token: string; password: string },
  clock: Clock = systemClock,
): Promise<void> {
  const consumed = await consumeToken(input.token, "PASSWORD_RESET", clock);
  if (!consumed.userId) throw new ApiError("TOKEN_INVALID", t("errors.tokenInvalid"), 400);
  const passwordHash = await hashPassword(input.password);
  await pool.query("UPDATE users SET password_hash = $2, updated_at = $3 WHERE id = $1", [
    consumed.userId,
    passwordHash,
    clock.now(),
  ]);
  await revokeAllSessions(consumed.userId);
  logger.info("password reset completed", { user_id: consumed.userId });
}

/** GET /api/v1/me — read through the RLS-scoped runtime role (ADR-007). */
export async function getMe(userId: string): Promise<PublicUser> {
  const user = await withUserTransaction(userId, async (client) => {
    const { rows } = await client.query<{
      id: string;
      email: string;
      display_name: string;
      created_at: Date;
    }>("SELECT id, email, display_name, created_at FROM users WHERE id = $1", [userId]);
    return rows[0] ?? null;
  });
  if (!user) throw new ApiError("UNAUTHENTICATED", t("errors.unauthenticated"), 401);
  return toPublicUser(user);
}
