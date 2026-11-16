import type { PoolClient } from "pg";

import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { writeAuditEvent } from "./audit";
import {
  ADMIN_ROLES,
  groupNotFound,
  requireRole,
  resolveMembership,
  MEMBER_COLUMNS,
  type MemberRow,
} from "./membership";

/**
 * Group service (GRP-1, plan §3 layering): route handlers stay thin; all
 * group operations run inside the caller's user transaction so RLS applies
 * (ADR-007), and membership is resolved before anything else (T2.4).
 */

/** CAT-1 system default categories, copied into every new group. */
export const DEFAULT_CATEGORY_NAMES = [
  "غذا",
  "حمل‌ونقل",
  "اقامت",
  "خرید",
  "تفریح",
  "قبوض",
  "سایر",
] as const;

/** v1 supports IRR only (constitution §1); anything else is rejected. */
export const SUPPORTED_CURRENCY = "IRR";

export interface PublicGroup {
  id: string;
  name: string;
  currency_code: string;
  owner_user_id: string;
  created_at: string;
  my_role?: string;
  my_member_id?: string;
}

interface GroupRow {
  id: string;
  owner_user_id: string;
  name: string;
  currency_code: string;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

const GROUP_COLUMNS = "id, owner_user_id, name, currency_code, created_at, updated_at, deleted_at";

function toPublicGroup(row: GroupRow, member?: MemberRow): PublicGroup {
  return {
    id: row.id,
    name: row.name,
    currency_code: row.currency_code,
    owner_user_id: row.owner_user_id,
    created_at: row.created_at.toISOString(),
    ...(member ? { my_role: member.role, my_member_id: member.id } : {}),
  };
}

export async function createGroup(
  userId: string,
  input: { name: string; currencyCode?: string },
): Promise<{ group: PublicGroup; member: MemberRow }> {
  const currencyCode = (input.currencyCode ?? SUPPORTED_CURRENCY).toUpperCase();
  if (currencyCode !== SUPPORTED_CURRENCY) {
    throw new ApiError("CURRENCY_NOT_SUPPORTED", t("errors.currencyNotSupported"), 422);
  }
  const result = await withUserTransaction(userId, async (client) => {
    const { rows: currency } = await client.query<{ code: string }>(
      "SELECT code FROM currencies WHERE code = $1",
      [currencyCode],
    );
    if (currency.length === 0) {
      throw new ApiError("CURRENCY_NOT_SUPPORTED", t("errors.currencyNotSupported"), 422);
    }
    const { rows: userRows } = await client.query<{ display_name: string }>(
      "SELECT display_name FROM users WHERE id = $1",
      [userId],
    );
    if (userRows.length === 0) {
      throw new ApiError("UNAUTHENTICATED", t("errors.unauthenticated"), 401);
    }

    const { rows: groupRows } = await client.query<GroupRow>(
      `INSERT INTO groups (owner_user_id, name, currency_code)
       VALUES ($1, $2, $3) RETURNING ${GROUP_COLUMNS}`,
      [userId, input.name, currencyCode],
    );
    const group = groupRows[0];

    const { rows: memberRows } = await client.query<MemberRow>(
      `INSERT INTO group_members (group_id, user_id, display_name, member_type, role, status)
       VALUES ($1, $2, $3, 'REGISTERED', 'OWNER', 'ACTIVE') RETURNING ${MEMBER_COLUMNS}`,
      [group.id, userId, userRows[0].display_name],
    );
    const member = memberRows[0];

    // CAT-1: default categories are seeded in the same transaction.
    for (const name of DEFAULT_CATEGORY_NAMES) {
      await client.query(
        "INSERT INTO categories (group_id, name, is_system) VALUES ($1, $2, true)",
        [group.id, name],
      );
    }

    await writeAuditEvent(client, {
      groupId: group.id,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "GROUP_CREATED",
      entityType: "group",
      entityId: group.id,
      summary: { name: group.name, currency_code: group.currency_code },
    });
    return { group, member };
  });
  logger.info("group created", { user_id: userId, group_id: result.group.id });
  return { group: toPublicGroup(result.group, result.member), member: result.member };
}

export async function listGroups(userId: string): Promise<PublicGroup[]> {
  return withUserTransaction(userId, async (client) => {
    const { rows } = await client.query<GroupRow & { my_role: string; my_member_id: string }>(
      `SELECT g.id, g.owner_user_id, g.name, g.currency_code, g.created_at, g.updated_at,
              g.deleted_at, m.role AS my_role, m.id AS my_member_id
         FROM groups g
         JOIN group_members m ON m.group_id = g.id AND m.user_id = $1 AND m.status = 'ACTIVE'
        WHERE g.deleted_at IS NULL
        ORDER BY g.created_at DESC`,
      [userId],
    );
    return rows.map((row) => ({
      ...toPublicGroup(row),
      my_role: row.my_role,
      my_member_id: row.my_member_id,
    }));
  });
}

export async function getGroup(
  userId: string,
  groupId: string,
): Promise<{ group: PublicGroup; member: MemberRow }> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const group = await loadGroup(client, groupId);
    return { group: toPublicGroup(group, member), member };
  });
}

export async function renameGroup(
  userId: string,
  groupId: string,
  input: { name: string },
): Promise<PublicGroup> {
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    requireRole(member, ...ADMIN_ROLES);
    const before = await loadGroup(client, groupId);
    const { rows } = await client.query<GroupRow>(
      `UPDATE groups SET name = $2, updated_at = now() WHERE id = $1 RETURNING ${GROUP_COLUMNS}`,
      [groupId, input.name],
    );
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "GROUP_RENAMED",
      entityType: "group",
      entityId: groupId,
      summary: { from: before.name, to: input.name },
    });
    return { group: rows[0], member };
  });
  return toPublicGroup(result.group, result.member);
}

/** Soft delete (Owner only): the row stays, `deleted_at` hides it everywhere. */
export async function deleteGroup(userId: string, groupId: string): Promise<void> {
  await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    requireRole(member, "OWNER");
    await client.query("UPDATE groups SET deleted_at = now(), updated_at = now() WHERE id = $1", [
      groupId,
    ]);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "GROUP_DELETED",
      entityType: "group",
      entityId: groupId,
      summary: {},
    });
  });
  logger.info("group soft-deleted", { user_id: userId, group_id: groupId });
}

async function loadGroup(client: PoolClient, groupId: string): Promise<GroupRow> {
  const { rows } = await client.query<GroupRow>(
    `SELECT ${GROUP_COLUMNS} FROM groups WHERE id = $1 AND deleted_at IS NULL`,
    [groupId],
  );
  if (rows.length === 0) throw groupNotFound();
  return rows[0];
}
