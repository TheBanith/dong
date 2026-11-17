import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { generateRawToken, hashToken } from "@/modules/auth/tokens";

/**
 * Group invitation tokens (GRP-4): one-time, 7-day TTL, only the SHA-256
 * hash is stored — in the dedicated `invitations` table (spec §4.1), which
 * binds the token to a group and optionally to the guest member to claim.
 * Issue/consume semantics mirror the auth one-time token service.
 */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InvitationRow {
  id: string;
  group_id: string;
  member_id: string | null;
  email: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}

export interface IssuedInvitation {
  raw: string;
  id: string;
  expiresAt: Date;
}

/**
 * Issue an invitation inside the caller's transaction. Any still-unused
 * invitation for the same member (or the same email, for generic invites)
 * is deleted first, so only the newest link works.
 */
export async function issueInvitation(
  client: PoolClient,
  opts: {
    groupId: string;
    memberId?: string | null;
    email: string;
    clock?: Clock;
  },
): Promise<IssuedInvitation> {
  const clock = opts.clock ?? systemClock;
  const now = clock.now();
  const raw = generateRawToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

  if (opts.memberId) {
    await client.query("DELETE FROM invitations WHERE member_id = $1 AND used_at IS NULL", [
      opts.memberId,
    ]);
  } else {
    await client.query(
      "DELETE FROM invitations WHERE group_id = $1 AND member_id IS NULL AND lower(email) = lower($2) AND used_at IS NULL",
      [opts.groupId, opts.email],
    );
  }
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO invitations (group_id, member_id, email, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [opts.groupId, opts.memberId ?? null, opts.email, hashToken(raw), expiresAt],
  );
  return { raw, id: rows[0].id, expiresAt };
}

/**
 * Read-only lookup for the invite landing page preview: resolves the raw
 * token to its invitation row WITHOUT consuming it (no UPDATE), classified
 * into the same TOKEN_INVALID / TOKEN_USED / TOKEN_EXPIRED errors that
 * consumeInvitation produces.
 */
export async function findInvitation(
  client: PoolClient,
  raw: string,
  clock: Clock = systemClock,
): Promise<InvitationRow> {
  const { rows } = await client.query<InvitationRow>(
    `SELECT id, group_id, member_id, email, expires_at, used_at, created_at
       FROM invitations WHERE token_hash = $1`,
    [hashToken(raw)],
  );
  if (rows.length === 0) {
    throw new ApiError("TOKEN_INVALID", t("errors.tokenInvalid"), 400);
  }
  if (rows[0].used_at) {
    throw new ApiError("TOKEN_USED", t("errors.tokenUsed"), 400);
  }
  if (rows[0].expires_at <= clock.now()) {
    throw new ApiError("TOKEN_EXPIRED", t("errors.tokenExpired"), 400);
  }
  return rows[0];
}

/**
 * Consume an invitation atomically inside the caller's transaction: the
 * UPDATE only matches an unused, unexpired row. On failure the row is
 * classified into TOKEN_USED / TOKEN_EXPIRED / TOKEN_INVALID, exactly like
 * the auth token service.
 */
export async function consumeInvitation(
  client: PoolClient,
  raw: string,
  clock: Clock = systemClock,
): Promise<InvitationRow> {
  const now = clock.now();
  const tokenHash = hashToken(raw);
  const { rows } = await client.query<InvitationRow>(
    `UPDATE invitations SET used_at = $1
      WHERE token_hash = $2 AND used_at IS NULL AND expires_at > $1
      RETURNING id, group_id, member_id, email, expires_at, used_at, created_at`,
    [now, tokenHash],
  );
  if (rows.length > 0) return rows[0];

  const { rows: existing } = await client.query<{ used_at: Date | null; expires_at: Date }>(
    "SELECT used_at, expires_at FROM invitations WHERE token_hash = $1",
    [tokenHash],
  );
  if (existing.length === 0) {
    throw new ApiError("TOKEN_INVALID", t("errors.tokenInvalid"), 400);
  }
  if (existing[0].used_at) {
    throw new ApiError("TOKEN_USED", t("errors.tokenUsed"), 400);
  }
  throw new ApiError("TOKEN_EXPIRED", t("errors.tokenExpired"), 400);
}
