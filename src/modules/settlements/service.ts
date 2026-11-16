import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { aggregateGroupBalances } from "@/modules/balances/service";
import { beginIdempotent, completeIdempotent } from "@/modules/expenses/idempotency";
import { tehranToday } from "@/modules/expenses/validation";
import { suggestSettlements } from "@/modules/finance";
import { writeAuditEvent } from "@/modules/groups/audit";
import {
  ADMIN_ROLES,
  findMemberInGroup,
  resolveMembership,
  type MemberRow,
} from "@/modules/groups/membership";
import { createNotificationsForEvent } from "@/modules/notifications/service";

import { assertSettledOnAllowed } from "./validation";

/**
 * Settlements service (BAL-2..4, feature 005). Every operation runs in
 * the caller's user transaction (RLS, ADR-007) after membership
 * resolution (Phase 2 contract). Settlements are IMMUTABLE financial
 * records (constitution P3, financial-rules §7): they are never edited —
 * correction is void (with a reason) + a new settlement — and the DB
 * triggers of migration 0004 enforce that for every role. Writes are
 * idempotent (ADR-008). All balance math stays in src/modules/finance
 * (P1); this service only records and reads rows.
 */

export interface SettlementInput {
  payerMemberId: string;
  receiverMemberId: string;
  amount: bigint;
  /** YYYY-MM-DD; null → today in Asia/Tehran. Never in the future. */
  settledOn: string | null;
  note: string | null;
}

export interface PublicSettlement {
  id: string;
  group_id: string;
  payer_member_id: string;
  receiver_member_id: string;
  amount: number;
  settled_on: string;
  note: string | null;
  status: string;
  created_by_member_id: string;
  voided_by_member_id: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface PublicSettlementSuggestion {
  from_member_id: string;
  to_member_id: string;
  amount: number;
}

interface SettlementRow {
  id: string;
  group_id: string;
  payer_member_id: string;
  receiver_member_id: string;
  amount: string;
  settled_on: string;
  note: string | null;
  status: string;
  created_by_member_id: string;
  voided_by_member_id: string | null;
  voided_at: Date | null;
  void_reason: string | null;
  created_at: Date;
}

const SETTLEMENT_COLUMNS = `id, group_id, payer_member_id, receiver_member_id, amount::text AS amount,
  settled_on::text AS settled_on, note, status, created_by_member_id,
  voided_by_member_id, voided_at, void_reason, created_at`;

function settlementNotFound(): ApiError {
  return new ApiError("SETTLEMENT_NOT_FOUND", t("errors.settlementNotFound"), 404);
}

function toPublicSettlement(row: SettlementRow): PublicSettlement {
  return {
    id: row.id,
    group_id: row.group_id,
    payer_member_id: row.payer_member_id,
    receiver_member_id: row.receiver_member_id,
    // Settlement amounts are user-entered Toman integers; the JSON number
    // representation follows the api-spec convention (exact for any
    // realistic settlement, and the DB/finance layers stay bigint).
    amount: Number(BigInt(row.amount)),
    settled_on: row.settled_on,
    note: row.note,
    status: row.status,
    created_by_member_id: row.created_by_member_id,
    voided_by_member_id: row.voided_by_member_id,
    voided_at: row.voided_at ? row.voided_at.toISOString() : null,
    void_reason: row.void_reason,
    created_at: row.created_at.toISOString(),
  };
}

export interface WriteContext {
  idempotencyKey: string;
  requestHash: string;
  clock?: Clock;
}

/**
 * Both settlement parties must be members of THIS group (the composite FK
 * is the DB layer of the same rule) and must be allowed to take part in a
 * new financial record: ACTIVE members and INVITED guests participate;
 * INACTIVE members do not (financial-rules §10.4/§10.8 — the same rule
 * Phase 3 applies to expense participants).
 */
async function assertSettlementParty(
  client: PoolClient,
  groupId: string,
  memberId: string,
): Promise<MemberRow> {
  const member = await findMemberInGroup(client, groupId, memberId);
  if (!member) {
    throw new ApiError("MEMBER_NOT_IN_GROUP", t("errors.memberNotInGroup"), 422);
  }
  if (member.status === "INACTIVE") {
    throw new ApiError("MEMBER_INACTIVE", t("errors.memberNotParticipable"), 422);
  }
  return member;
}

/** POST /groups/{id}/settlements — record a settlement (BAL-2, BAL-3). */
export async function createSettlement(
  userId: string,
  groupId: string,
  input: SettlementInput,
  ctx: WriteContext,
): Promise<{ status: number; body: PublicSettlement }> {
  const clock = ctx.clock ?? systemClock;
  const settledOn = input.settledOn ?? tehranToday(clock);
  assertSettledOnAllowed(settledOn, clock);
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const idem = await beginIdempotent<PublicSettlement>(
      client,
      userId,
      ctx.idempotencyKey,
      ctx.requestHash,
    );
    if (idem.kind === "replay") return { status: idem.status, body: idem.body };

    if (input.payerMemberId === input.receiverMemberId) {
      throw new ApiError("SAME_MEMBER", t("errors.sameMember"), 422);
    }
    const payer = await assertSettlementParty(client, groupId, input.payerMemberId);
    const receiver = await assertSettlementParty(client, groupId, input.receiverMemberId);

    const { rows } = await client.query<SettlementRow>(
      `INSERT INTO settlements
         (group_id, payer_member_id, receiver_member_id, amount, settled_on, note, created_by_member_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')
       RETURNING ${SETTLEMENT_COLUMNS}`,
      [
        groupId,
        input.payerMemberId,
        input.receiverMemberId,
        input.amount.toString(),
        settledOn,
        input.note,
        member.id,
      ],
    );
    const settlement = rows[0];
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "SETTLEMENT_CREATED",
      entityType: "settlement",
      entityId: settlement.id,
      summary: {
        payer_member_id: input.payerMemberId,
        receiver_member_id: input.receiverMemberId,
        amount: input.amount.toString(),
      },
    });
    await createNotificationsForEvent(client, {
      groupId,
      actorUserId: userId,
      type: "SETTLEMENT_CREATED",
      payload: {
        settlement_id: settlement.id,
        amount: input.amount.toString(),
        payer_name: payer.display_name,
        receiver_name: receiver.display_name,
      },
    });
    const body = toPublicSettlement(settlement);
    await completeIdempotent(client, userId, ctx.idempotencyKey, 201, body);
    return { status: 201, body };
  });
  logger.info("settlement created", { group_id: groupId, settlement_id: result.body.id });
  return result;
}

export interface ListSettlementsFilters {
  memberId?: string;
  limit?: number;
  cursor?: string;
}

interface CursorPayload {
  d: string;
  c: string;
  i: string;
}

function encodeCursor(row: SettlementRow): string {
  const payload: CursorPayload = {
    d: row.settled_on,
    c: row.created_at.toISOString(),
    i: row.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as CursorPayload;
    if (
      typeof parsed.d !== "string" ||
      typeof parsed.c !== "string" ||
      typeof parsed.i !== "string"
    ) {
      throw new Error("bad cursor");
    }
    return parsed;
  } catch {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      cursor: "cursor_invalid",
    });
  }
}

/** GET /groups/{id}/settlements — cursor-paginated list; VOIDED rows are
 *  included and marked by their status (history is never hidden, P3). */
export async function listSettlements(
  userId: string,
  groupId: string,
  filters: ListSettlementsFilters = {},
): Promise<{ settlements: PublicSettlement[]; next_cursor: string | null }> {
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);

    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
    const conditions: string[] = ["group_id = $1"];
    const params: unknown[] = [groupId];
    if (filters.memberId) {
      params.push(filters.memberId);
      conditions.push(
        `(payer_member_id = $${params.length}::uuid OR receiver_member_id = $${params.length}::uuid)`,
      );
    }
    if (filters.cursor) {
      const cursor = decodeCursor(filters.cursor);
      params.push(cursor.d, cursor.c, cursor.i);
      conditions.push(
        `(settled_on, created_at, id) < ($${params.length - 2}::date, $${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }
    params.push(limit + 1);
    const { rows } = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS} FROM settlements
        WHERE ${conditions.join(" AND ")}
        ORDER BY settled_on DESC, created_at DESC, id DESC
        LIMIT $${params.length}`,
      params,
    );
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      settlements: page.map(toPublicSettlement),
      next_cursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    };
  });
}

async function loadSettlementRow(
  client: PoolClient,
  groupId: string,
  settlementId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<SettlementRow | null> {
  const { rows } = await client.query<SettlementRow>(
    `SELECT ${SETTLEMENT_COLUMNS} FROM settlements WHERE id = $1 AND group_id = $2${opts.forUpdate ? " FOR UPDATE" : ""}`,
    [settlementId, groupId],
  );
  return rows[0] ?? null;
}

/** POST /groups/{id}/settlements/{sid}/void — the ONLY way a settlement
 *  changes after creation (financial-rules §7): ACTIVE → VOIDED, with a
 *  reason, by its creator or an Admin+ (spec §2 matrix). */
export async function voidSettlement(
  userId: string,
  groupId: string,
  settlementId: string,
  input: { reason: string },
  ctx: WriteContext,
): Promise<{ status: number; body: PublicSettlement }> {
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const idem = await beginIdempotent<PublicSettlement>(
      client,
      userId,
      ctx.idempotencyKey,
      ctx.requestHash,
    );
    if (idem.kind === "replay") return { status: idem.status, body: idem.body };

    const settlement = await loadSettlementRow(client, groupId, settlementId, { forUpdate: true });
    if (!settlement) throw settlementNotFound();
    if (settlement.created_by_member_id !== member.id && !ADMIN_ROLES.includes(member.role)) {
      throw new ApiError("FORBIDDEN", t("errors.forbidden"), 403);
    }
    if (settlement.status === "VOIDED") {
      throw new ApiError("ALREADY_VOIDED", t("errors.alreadyVoided"), 409);
    }

    const { rows } = await client.query<SettlementRow>(
      `UPDATE settlements
          SET status = 'VOIDED', voided_by_member_id = $3, voided_at = now(), void_reason = $4
        WHERE id = $1 AND group_id = $2
        RETURNING ${SETTLEMENT_COLUMNS}`,
      [settlementId, groupId, member.id, input.reason],
    );
    const updated = rows[0];
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "SETTLEMENT_VOIDED",
      entityType: "settlement",
      entityId: settlementId,
      summary: { reason: input.reason },
    });
    const payer = await findMemberInGroup(client, groupId, settlement.payer_member_id);
    const receiver = await findMemberInGroup(client, groupId, settlement.receiver_member_id);
    await createNotificationsForEvent(client, {
      groupId,
      actorUserId: userId,
      type: "SETTLEMENT_VOIDED",
      payload: {
        settlement_id: settlementId,
        amount: settlement.amount,
        payer_name: payer?.display_name ?? "",
        receiver_name: receiver?.display_name ?? "",
      },
    });
    const body = toPublicSettlement(updated);
    await completeIdempotent(client, userId, ctx.idempotencyKey, 200, body);
    return { status: 200, body };
  });
  logger.info("settlement voided", { group_id: groupId, settlement_id: settlementId });
  return result;
}

/** GET /groups/{id}/settlement-suggestions — Simplify Debts (BAL-4):
 *  computed live from the group's balances via the finance module;
 *  display-only, creates nothing. */
export async function getSettlementSuggestions(
  userId: string,
  groupId: string,
): Promise<{ group_id: string; suggestions: PublicSettlementSuggestion[] }> {
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { balances } = await aggregateGroupBalances(client, groupId);
    const suggestions = suggestSettlements(
      [...balances.entries()].map(([memberId, balance]) => ({ memberId, balance })),
    );
    return {
      group_id: groupId,
      suggestions: suggestions.map((s) => ({
        from_member_id: s.fromMemberId,
        to_member_id: s.toMemberId,
        amount: Number(s.amount),
      })),
    };
  });
}
