import type { PoolClient } from "pg";

import type { MemberRole, MemberStatus, MemberType } from "@/db/schema";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

/**
 * Membership resolution (brief T2.4, plan §3): EVERY group-scoped operation
 * resolves the caller's membership first, inside the caller's user
 * transaction (RLS context set). Error contract:
 *   - no membership row, or group missing/soft-deleted → 404 GROUP_NOT_FOUND
 *     (existence of other people's groups is never leaked);
 *   - membership INACTIVE → 403 MEMBER_INACTIVE;
 *   - role not allowed for the operation → 403 FORBIDDEN_ROLE (requireRole).
 */

export interface MemberRow {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  member_type: MemberType;
  role: MemberRole;
  status: MemberStatus;
  created_at: Date;
  updated_at: Date;
}

export const MEMBER_COLUMNS =
  "id, group_id, user_id, display_name, member_type, role, status, created_at, updated_at";

export function groupNotFound(): ApiError {
  return new ApiError("GROUP_NOT_FOUND", t("errors.groupNotFound"), 404);
}

export async function resolveMembership(
  client: PoolClient,
  groupId: string,
  userId: string,
): Promise<MemberRow> {
  const { rows } = await client.query<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE group_id = $1 AND user_id = $2`,
    [groupId, userId],
  );
  const member = rows[0];
  if (!member) throw groupNotFound();
  if (member.status !== "ACTIVE") {
    // INACTIVE (or a user-linked INVITED row, which the flows never create)
    // means the membership exists but may not act.
    throw new ApiError("MEMBER_INACTIVE", t("errors.memberInactive"), 403);
  }
  const { rows: groups } = await client.query<{ id: string }>(
    "SELECT id FROM groups WHERE id = $1 AND deleted_at IS NULL",
    [groupId],
  );
  if (groups.length === 0) throw groupNotFound();
  return member;
}

/** Role gate for an already-resolved ACTIVE membership (spec §2 matrix). */
export function requireRole(member: MemberRow, ...roles: MemberRole[]): void {
  if (!roles.includes(member.role)) {
    throw new ApiError("FORBIDDEN_ROLE", t("errors.forbiddenRole"), 403);
  }
}

export const ADMIN_ROLES: MemberRole[] = ["OWNER", "ADMIN"];

/** Loads a member of the group by id (composite scoping: id AND group_id). */
export async function findMemberInGroup(
  client: PoolClient,
  groupId: string,
  memberId: string,
): Promise<MemberRow | null> {
  const { rows } = await client.query<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE id = $1 AND group_id = $2`,
    [memberId, groupId],
  );
  return rows[0] ?? null;
}

export function memberNotFound(): ApiError {
  return new ApiError("MEMBER_NOT_FOUND", t("errors.memberNotFound"), 404);
}

/** True for Postgres unique-violation errors (defence-in-depth layer, P5). */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === "23505" && (constraint === undefined || e.constraint === constraint);
}
