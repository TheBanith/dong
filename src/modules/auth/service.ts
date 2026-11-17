import { systemClock, type Clock } from "@/adapters/clock";
import { passwordResetEmail, registrationEmail } from "@/adapters/email/templates";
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
 * POST /auth/register/request — ALWAYS succeeds identically (anti-enumeration,
 * api-spec). Only sends a link when no account exists for the email yet.
 * Token + outbox row are written in one transaction (ADR-002).
 */
export async function requestRegistration(
  emailRaw: string,
  opts: { inviteToken?: string | null } = {},
  clock: Clock = systemClock,
): Promise<void> {
  const email = normalizeEmail(emailRaw);
  const existing = await findUserByEmail(email);
  if (existing) {
    logger.info("registration requested for existing email; no link sent");
    return;
  }
  await withPrivilegedTransaction(async (client) => {
    const issued = await issueToken({ purpose: "REGISTER", email, clock, client });
    // Seamless invite flow: a pending invitation is appended to the
    // completion link, so finishing registration can hand the browser
    // straight back to /accept-invite. The response stays identical
    // either way (anti-enumeration is unaffected).
    const inviteSuffix = opts.inviteToken
      ? `&invite=${encodeURIComponent(opts.inviteToken)}`
      : "";
    const link = `${appBaseUrl()}/register/complete?token=${encodeURIComponent(issued.raw)}${inviteSuffix}`;
    await enqueueEmail(client, registrationEmail(email, link));
  });
  logger.info("registration link queued");
}

/**
 * POST /auth/register/complete — consumes the registration token, creates the
 * account (email proven by the link, so it is verified at creation) and
 * starts a session.
 */
export async function completeRegistration(
  input: { token: string; displayName: string; password: string },
  meta: { userAgent?: string | null; ipAddress?: string | null } = {},
  clock: Clock = systemClock,
): Promise<{ user: PublicUser; session: CreatedSession }> {
  const consumed = await consumeToken(input.token, "REGISTER", clock);
  const email = consumed.email;
  if (!email) throw new ApiError("TOKEN_INVALID", t("errors.tokenInvalid"), 400);

  const existing = await findUserByEmail(email);
  if (existing) throw new ApiError("EMAIL_TAKEN", t("errors.emailTaken"), 409);

  const passwordHash = await hashPassword(input.password);
  const { rows } = await pool.query<{
    id: string;
    email: string;
    display_name: string;
    created_at: Date;
  }>(
    `INSERT INTO users (email, password_hash, display_name, email_verified_at)
     VALUES ($1, $2, $3, $4) RETURNING id, email, display_name, created_at`,
    [normalizeEmail(email), passwordHash, input.displayName, clock.now()],
  );
  const user = toPublicUser(rows[0]);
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
