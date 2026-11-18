import type { PoolClient } from "pg";

import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { aggregateBalancesForGroups } from "@/modules/balances/service";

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

export interface GroupLastExpense {
  description: string;
  /** Gregorian ISO date (YYYY-MM-DD), like every expense_date in the API. */
  expense_date: string;
}

export interface GroupMemberPreview {
  id: string;
  display_name: string;
}

export interface PublicGroup {
  id: string;
  name: string;
  currency_code: string;
  owner_user_id: string;
  created_at: string;
  my_role?: string;
  my_member_id?: string;
  /**
   * List-only extras (Direction B groups home, DEC-2026-11-18-B) —
   * populated by listGroups, absent from create/detail responses.
   * `my_balance` is the caller's computed balance (integer Toman,
   * serialized as a string like every bigint money value at the API
   * edge); balances are computed, never stored (P4).
   */
  member_count?: number;
  my_balance?: string;
  last_expense?: GroupLastExpense | null;
  members_preview?: GroupMemberPreview[];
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

/** Avatar-stack size on the groups home (Direction B). */
const MEMBER_PREVIEW_LIMIT = 4;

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
    if (rows.length === 0) return [];
    const groupIds = rows.map((row) => row.id);

    // Direction B extras (DEC-2026-11-18-B), each fetched for ALL of the
    // caller's groups in a constant number of grouped statements — never
    // a per-group loop. Balances reuse the balances module's aggregation
    // + the finance module's formula (P1/P4).
    const balancesByGroup = await aggregateBalancesForGroups(client, groupIds);

    const { rows: memberRows } = await client.query<{
      group_id: string;
      id: string;
      display_name: string;
      member_count: number;
    }>(
      `SELECT m.group_id, m.id, m.display_name,
              COUNT(*) OVER (PARTITION BY m.group_id)::int AS member_count
         FROM group_members m
        WHERE m.group_id = ANY($1::uuid[]) AND m.status = 'ACTIVE'
        ORDER BY m.group_id, m.created_at ASC, m.id ASC`,
      [groupIds],
    );
    const memberCountByGroup = new Map<string, number>();
    const previewByGroup = new Map<string, GroupMemberPreview[]>();
    for (const member of memberRows) {
      memberCountByGroup.set(member.group_id, member.member_count);
      const preview = previewByGroup.get(member.group_id) ?? [];
      if (preview.length < MEMBER_PREVIEW_LIMIT) {
        preview.push({ id: member.id, display_name: member.display_name });
      }
      previewByGroup.set(member.group_id, preview);
    }

    const { rows: expenseRows } = await client.query<{
      group_id: string;
      description: string;
      expense_date: string;
    }>(
      `SELECT DISTINCT ON (e.group_id)
              e.group_id, e.description, e.expense_date::text AS expense_date
         FROM expenses e
        WHERE e.group_id = ANY($1::uuid[]) AND e.deleted_at IS NULL
        ORDER BY e.group_id, e.expense_date DESC, e.created_at DESC, e.id DESC`,
      [groupIds],
    );
    const lastExpenseByGroup = new Map(
      expenseRows.map((row) => [
        row.group_id,
        { description: row.description, expense_date: row.expense_date },
      ]),
    );

    return rows.map((row) => ({
      ...toPublicGroup(row),
      my_role: row.my_role,
      my_member_id: row.my_member_id,
      member_count: memberCountByGroup.get(row.id) ?? 0,
      my_balance: (balancesByGroup.get(row.id)?.get(row.my_member_id) ?? 0n).toString(),
      last_expense: lastExpenseByGroup.get(row.id) ?? null,
      members_preview: previewByGroup.get(row.id) ?? [],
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
