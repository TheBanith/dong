import type { PoolClient } from "pg";

/**
 * Audit events (spec §4.1, GRP-7): who / when / what only — actor, action,
 * group, target and a small summary. Never full snapshots (constitution P3)
 * and never other members' emails (P10).
 */
export const AUDIT_EVENT_TYPES = [
  "GROUP_CREATED",
  "GROUP_RENAMED",
  "GROUP_DELETED",
  "MEMBER_ADDED",
  "MEMBER_INVITED",
  "MEMBER_CLAIMED",
  "MEMBER_DEACTIVATED",
  "MEMBER_ROLE_CHANGED",
  "OWNERSHIP_TRANSFERRED",
  "EXPENSE_CREATED",
  "EXPENSE_UPDATED",
  "EXPENSE_DELETED",
  "SETTLEMENT_CREATED",
  "SETTLEMENT_VOIDED",
] as const;
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

export interface AuditInput {
  groupId: string;
  actorUserId: string;
  actorMemberId?: string | null;
  eventType: AuditEventType;
  entityType: "group" | "member" | "category" | "expense" | "settlement";
  entityId?: string | null;
  summary?: Record<string, unknown>;
}

export async function writeAuditEvent(client: PoolClient, input: AuditInput): Promise<void> {
  await client.query(
    `INSERT INTO audit_events
       (group_id, actor_user_id, actor_member_id, event_type, entity_type, entity_id, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.groupId,
      input.actorUserId,
      input.actorMemberId ?? null,
      input.eventType,
      input.entityType,
      input.entityId ?? null,
      JSON.stringify(input.summary ?? {}),
    ],
  );
}
