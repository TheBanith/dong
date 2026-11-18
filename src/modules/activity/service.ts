import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { resolveMembership } from "@/modules/groups/membership";

/**
 * Group activity feed (A1 «تایم‌لاین», DEC-2026-11-18-C).
 *
 * Data source decision: `audit_events` is the feed's spine. Every
 * in-scope action already writes exactly one audit row inside its
 * domain transaction (who/when/what, constitution P3), the table is
 * RLS-scoped to group members, and it is the ONLY source that still
 * sees soft-deleted expenses and voided settlements as events. Its
 * `summary` jsonb is deliberately thin, though (an expense's
 * description, a voided settlement's amount/payer/receiver are not in
 * it), so each row is LEFT JOINed back to its source row — expenses
 * (kept after soft delete), settlements (kept after void) and
 * group_members — for the display fields. Amounts prefer the audit
 * summary (the value AT event time, e.g. an expense's total before a
 * later edit) and fall back to the joined source row.
 *
 * Limits of this source, accepted for v1 of the feed: events are only
 * as old as the audit log (written since Phase 2 — i.e. complete for
 * this app), group-level events (GROUP_CREATED / RENAMED / DELETED,
 * role changes, deactivations, invitations sent) are intentionally not
 * shown, and an expense update shows the post-update description.
 */

export const ACTIVITY_EVENT_TYPES = [
  "EXPENSE_CREATED",
  "EXPENSE_UPDATED",
  "EXPENSE_DELETED",
  "SETTLEMENT_CREATED",
  "SETTLEMENT_VOIDED",
  "MEMBER_CLAIMED",
  "MEMBER_ADDED",
] as const;
export type ActivityEventType = (typeof ACTIVITY_EVENT_TYPES)[number];

export interface PublicActivityEvent {
  id: string;
  type: ActivityEventType;
  /** The member who performed the action (null when unresolvable). */
  actor_member_id: string | null;
  actor_name: string | null;
  /** Persian one-line summary rendered from i18n at read time. */
  summary: string;
  /** Integer Toman as a string for expense/settlement events, else null. */
  amount: string | null;
  description: string | null;
  payer_name: string | null;
  receiver_name: string | null;
  member_name: string | null;
  created_at: string;
}

interface ActivityRow {
  id: string;
  event_type: ActivityEventType;
  summary: Record<string, unknown>;
  created_at: Date;
  actor_member_id: string | null;
  actor_name: string | null;
  expense_description: string | null;
  expense_amount: string | null;
  settlement_amount: string | null;
  payer_name: string | null;
  receiver_name: string | null;
  member_name: string | null;
}

function summaryAmount(summary: Record<string, unknown>): string | null {
  const v = summary.total_amount ?? summary.amount;
  return typeof v === "string" || typeof v === "number" ? String(v) : null;
}

/** One-line Persian summary of one activity event (i18n at read time,
 *  the same pattern as buildNotificationSummary). */
export function buildActivitySummary(row: ActivityRow): string {
  const actor = row.actor_name ?? "";
  const description = row.expense_description ?? "";
  switch (row.event_type) {
    case "EXPENSE_CREATED":
      return t("activity.summaryExpenseCreated")
        .replace("{actor}", actor)
        .replace("{description}", description);
    case "EXPENSE_UPDATED":
      return t("activity.summaryExpenseUpdated")
        .replace("{actor}", actor)
        .replace("{description}", description);
    case "EXPENSE_DELETED":
      return t("activity.summaryExpenseDeleted")
        .replace("{actor}", actor)
        .replace("{description}", description);
    case "SETTLEMENT_CREATED":
      return t("activity.summarySettlementCreated")
        .replace("{payer}", row.payer_name ?? "")
        .replace("{receiver}", row.receiver_name ?? "");
    case "SETTLEMENT_VOIDED":
      return t("activity.summarySettlementVoided")
        .replace("{actor}", actor)
        .replace("{payer}", row.payer_name ?? "")
        .replace("{receiver}", row.receiver_name ?? "");
    case "MEMBER_CLAIMED":
      return t("activity.summaryMemberJoined").replace(
        "{member}",
        row.member_name ?? actor,
      );
    case "MEMBER_ADDED":
      return t("activity.summaryMemberAdded")
        .replace("{actor}", actor)
        .replace("{member}", row.member_name ?? "");
  }
}

function toPublicEvent(row: ActivityRow): PublicActivityEvent {
  const isExpense = row.event_type.startsWith("EXPENSE");
  const isSettlement = row.event_type.startsWith("SETTLEMENT");
  return {
    id: row.id,
    type: row.event_type,
    actor_member_id: row.actor_member_id,
    actor_name: row.actor_name,
    summary: buildActivitySummary(row),
    amount: isExpense
      ? (summaryAmount(row.summary) ?? row.expense_amount)
      : isSettlement
        ? (summaryAmount(row.summary) ?? row.settlement_amount)
        : null,
    description: isExpense ? row.expense_description : null,
    payer_name: isSettlement ? row.payer_name : null,
    receiver_name: isSettlement ? row.receiver_name : null,
    member_name: row.event_type.startsWith("MEMBER") ? row.member_name : null,
    created_at: row.created_at.toISOString(),
  };
}

interface CursorPayload {
  c: string;
  i: string;
}

function encodeCursor(row: ActivityRow): string {
  const payload: CursorPayload = { c: row.created_at.toISOString(), i: row.id };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as CursorPayload;
    if (typeof parsed.c !== "string" || typeof parsed.i !== "string") {
      throw new Error("bad cursor");
    }
    return parsed;
  } catch {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      cursor: "cursor_invalid",
    });
  }
}

/**
 * GET /groups/{id}/activity — the group's timeline, newest first, with
 * the notifications-style (created_at, id) cursor. Access control is
 * the Phase 2 contract via resolveMembership: non-member (or deleted
 * group) → 404 GROUP_NOT_FOUND, INACTIVE member → 403 MEMBER_INACTIVE;
 * all reads run under the caller's RLS user transaction.
 */
export async function listGroupActivity(
  userId: string,
  groupId: string,
  filters: { limit?: number; cursor?: string } = {},
): Promise<{ events: PublicActivityEvent[]; next_cursor: string | null }> {
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
  const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { rows } = await client.query<ActivityRow>(
      `SELECT a.id, a.event_type, a.summary, a.created_at, a.actor_member_id,
              actor.display_name AS actor_name,
              e.description AS expense_description,
              e.total_amount::text AS expense_amount,
              s.amount::text AS settlement_amount,
              sp.display_name AS payer_name,
              sr.display_name AS receiver_name,
              subj.display_name AS member_name
         FROM audit_events a
         LEFT JOIN group_members actor ON actor.id = a.actor_member_id
         LEFT JOIN expenses e
           ON a.entity_type = 'expense' AND e.id = a.entity_id AND e.group_id = a.group_id
         LEFT JOIN settlements s
           ON a.entity_type = 'settlement' AND s.id = a.entity_id AND s.group_id = a.group_id
         LEFT JOIN group_members sp ON sp.id = s.payer_member_id
         LEFT JOIN group_members sr ON sr.id = s.receiver_member_id
         LEFT JOIN group_members subj
           ON a.entity_type = 'member' AND subj.id = a.entity_id AND subj.group_id = a.group_id
        WHERE a.group_id = $1
          AND a.event_type = ANY($2::text[])
          AND ($3::timestamptz IS NULL OR (a.created_at, a.id) < ($3::timestamptz, $4::uuid))
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $5`,
      [groupId, [...ACTIVITY_EVENT_TYPES], cursor?.c ?? null, cursor?.i ?? null, limit + 1],
    );
    const page = rows.slice(0, limit);
    return {
      events: page.map(toPublicEvent),
      next_cursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    };
  });
}
