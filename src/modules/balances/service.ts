import type { PoolClient } from "pg";

import { withUserTransaction } from "@/db/transactions";
import { logger } from "@/lib/logger";
import { computeBalances, type MemberTotals } from "@/modules/finance";
import { resolveMembership, type MemberRow } from "@/modules/groups/membership";

/**
 * Balances service (BAL-1..4, features 004 + 005). Balances are ALWAYS
 * computed from records and never stored (constitution P4): SQL only
 * aggregates the paid / share sums over the group's NON-DELETED expenses
 * and the settlement sums over its ACTIVE settlements; the balance
 * formula itself lives exclusively in src/modules/finance (P1).
 *
 * Settlement aggregates (Phase 5) follow the ADR-003 mapping pinned in
 * finance/balances.ts: `settlementsReceived[m]` sums ACTIVE settlements
 * where m is the PAYER (paying raises m's balance) and
 * `settlementsSent[m]` sums those where m is the RECEIVER. VOIDED
 * settlements never enter the computation (financial-rules §6).
 */

export interface PublicMemberBalance {
  member_id: string;
  display_name: string;
  member_type: string;
  status: string;
  paid_total: number;
  share_total: number;
  /** Positive = creditor (طلبکار), negative = debtor (بدهکار), 0 = settled. */
  balance: number;
}

export interface PublicGroupBalances {
  group_id: string;
  balances: PublicMemberBalance[];
  /** Σ of all balances — invariantly 0 (financial-rules §6). */
  total: number;
}

export interface GroupBalanceAggregates {
  members: MemberRow[];
  paidByMember: Map<string, bigint>;
  shareByMember: Map<string, bigint>;
  balances: Map<string, bigint>;
}

interface AggregateRow extends MemberRow {
  paid_total: string;
  share_total: string;
  settlements_received_total: string;
  settlements_sent_total: string;
}

/**
 * All four aggregates as ONE statement (Phase 10 load-test fix, T10.2).
 * The previous shape ran the member list and each SUM as separate
 * statements; under READ COMMITTED every statement sees a NEW snapshot,
 * so a concurrent expense commit landing between two SUMs produced a
 * transiently inconsistent result (Σ balances ≠ 0 in responses and in
 * the invariant log — 71 occurrences in one 50-client load run, with the
 * underlying records always correct). One statement = one snapshot =
 * the invariant holds for every response. SQL still only aggregates;
 * the balance formula stays in src/modules/finance (P1/P4).
 */
const AGGREGATES_SQL = `
  SELECT m.id, m.group_id, m.user_id, m.display_name, m.member_type,
         m.role, m.status, m.created_at, m.updated_at,
         COALESCE(p.total, 0)::text  AS paid_total,
         COALESCE(s.total, 0)::text  AS share_total,
         COALESCE(sr.total, 0)::text AS settlements_received_total,
         COALESCE(ss.total, 0)::text AS settlements_sent_total
    FROM group_members m
    LEFT JOIN (
      SELECT child.member_id, SUM(child.amount) AS total
        FROM expense_payers child
        JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
       WHERE child.group_id = $1 AND e.deleted_at IS NULL
       GROUP BY child.member_id
    ) p ON p.member_id = m.id
    LEFT JOIN (
      SELECT child.member_id, SUM(child.share_amount) AS total
        FROM expense_splits child
        JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
       WHERE child.group_id = $1 AND e.deleted_at IS NULL
       GROUP BY child.member_id
    ) s ON s.member_id = m.id
    LEFT JOIN (
      SELECT payer_member_id AS member_id, SUM(amount) AS total
        FROM settlements
       WHERE group_id = $1 AND status = 'ACTIVE'
       GROUP BY payer_member_id
    ) sr ON sr.member_id = m.id
    LEFT JOIN (
      SELECT receiver_member_id AS member_id, SUM(amount) AS total
        FROM settlements
       WHERE group_id = $1 AND status = 'ACTIVE'
       GROUP BY receiver_member_id
    ) ss ON ss.member_id = m.id
   WHERE m.group_id = $1
   ORDER BY m.created_at ASC`;

/**
 * Computes every group member's balance inside an EXISTING transaction
 * (the caller owns the RLS user context). Includes ALL members — active,
 * inactive and guests — including members with no financial activity
 * (BAL-4: they appear with 0). Shared by the balances endpoint and the
 * Phase 2 member-deactivation hook (T4.4).
 */
export async function aggregateGroupBalances(
  client: PoolClient,
  groupId: string,
): Promise<GroupBalanceAggregates> {
  const { rows } = await client.query<AggregateRow>(AGGREGATES_SQL, [groupId]);
  const members: MemberRow[] = rows.map((r) => ({
    id: r.id,
    group_id: r.group_id,
    user_id: r.user_id,
    display_name: r.display_name,
    member_type: r.member_type,
    role: r.role,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
  const paidByMember = new Map(rows.map((r) => [r.id, BigInt(r.paid_total)]));
  const shareByMember = new Map(rows.map((r) => [r.id, BigInt(r.share_total)]));
  const totals: MemberTotals[] = rows.map((r) => ({
    memberId: r.id,
    paid: BigInt(r.paid_total),
    share: BigInt(r.share_total),
    settlementsReceived: BigInt(r.settlements_received_total),
    settlementsSent: BigInt(r.settlements_sent_total),
  }));
  const balances = new Map(computeBalances(totals).map((b) => [b.memberId, b.balance]));
  return { members, paidByMember, shareByMember, balances };
}

/**
 * The same four aggregates as AGGREGATES_SQL, but for MANY groups in ONE
 * statement (Direction B groups home, DEC-2026-11-18-B): every subquery
 * groups by (group_id, member_id) and the member scan is restricted to
 * the requested groups, so the caller pays a constant number of queries
 * however many groups the user has — no per-group loop. SQL still only
 * aggregates; balances are then computed per group by the same finance
 * `computeBalances` used everywhere else (P1/P4).
 */
const MULTI_GROUP_AGGREGATES_SQL = `
  SELECT m.id, m.group_id, m.user_id, m.display_name, m.member_type,
         m.role, m.status, m.created_at, m.updated_at,
         COALESCE(p.total, 0)::text  AS paid_total,
         COALESCE(s.total, 0)::text  AS share_total,
         COALESCE(sr.total, 0)::text AS settlements_received_total,
         COALESCE(ss.total, 0)::text AS settlements_sent_total
    FROM group_members m
    LEFT JOIN (
      SELECT child.group_id, child.member_id, SUM(child.amount) AS total
        FROM expense_payers child
        JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
       WHERE e.deleted_at IS NULL
       GROUP BY child.group_id, child.member_id
    ) p ON p.member_id = m.id AND p.group_id = m.group_id
    LEFT JOIN (
      SELECT child.group_id, child.member_id, SUM(child.share_amount) AS total
        FROM expense_splits child
        JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
       WHERE e.deleted_at IS NULL
       GROUP BY child.group_id, child.member_id
    ) s ON s.member_id = m.id AND s.group_id = m.group_id
    LEFT JOIN (
      SELECT group_id, payer_member_id AS member_id, SUM(amount) AS total
        FROM settlements
       WHERE status = 'ACTIVE'
       GROUP BY group_id, payer_member_id
    ) sr ON sr.member_id = m.id AND sr.group_id = m.group_id
    LEFT JOIN (
      SELECT group_id, receiver_member_id AS member_id, SUM(amount) AS total
        FROM settlements
       WHERE status = 'ACTIVE'
       GROUP BY group_id, receiver_member_id
    ) ss ON ss.member_id = m.id AND ss.group_id = m.group_id
   WHERE m.group_id = ANY($1::uuid[])
   ORDER BY m.group_id, m.created_at ASC`;

/**
 * Balances for every member of each requested group, computed inside an
 * EXISTING transaction: groupId → (memberId → balance). Every requested
 * group id is present in the result (a group with no member rows — which
 * cannot happen for groups the caller belongs to — maps to an empty map).
 */
export async function aggregateBalancesForGroups(
  client: PoolClient,
  groupIds: string[],
): Promise<Map<string, Map<string, bigint>>> {
  const result = new Map<string, Map<string, bigint>>();
  if (groupIds.length === 0) return result;
  const { rows } = await client.query<AggregateRow>(MULTI_GROUP_AGGREGATES_SQL, [groupIds]);
  const rowsByGroup = new Map<string, AggregateRow[]>();
  for (const row of rows) {
    const list = rowsByGroup.get(row.group_id) ?? [];
    list.push(row);
    rowsByGroup.set(row.group_id, list);
  }
  for (const [groupId, groupRows] of rowsByGroup) {
    const totals: MemberTotals[] = groupRows.map((r) => ({
      memberId: r.id,
      paid: BigInt(r.paid_total),
      share: BigInt(r.share_total),
      settlementsReceived: BigInt(r.settlements_received_total),
      settlementsSent: BigInt(r.settlements_sent_total),
    }));
    result.set(groupId, new Map(computeBalances(totals).map((b) => [b.memberId, b.balance])));
  }
  for (const groupId of groupIds) {
    if (!result.has(groupId)) result.set(groupId, new Map());
  }
  return result;
}

export interface PublicGroupTotals {
  group_id: string;
  /** Σ total_amount over the group's NON-DELETED expenses (settlements
   *  are NOT expenses and never enter this sum — Tricount semantics). */
  group_total: string;
  /** Σ of the CALLER's member share_amount over the same expenses. */
  my_share: string;
  my_member_id: string;
}

/**
 * Group totals for the T3 Action Dock (DEC-2026-11-18-C): two plain SQL
 * aggregates over non-deleted expenses / the caller's expense_splits.
 * This is aggregation only — no balance formula, nothing stored — so it
 * does not touch src/modules/finance (P1/P4 stay intact). Amounts are
 * integer Toman serialized as strings (bigint-safe, like Direction B's
 * `my_balance`).
 */
export async function getGroupTotals(userId: string, groupId: string): Promise<PublicGroupTotals> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const { rows } = await client.query<{ group_total: string; my_share: string }>(
      `SELECT
         COALESCE((SELECT SUM(total_amount) FROM expenses
                    WHERE group_id = $1 AND deleted_at IS NULL), 0)::text AS group_total,
         COALESCE((SELECT SUM(s.share_amount) FROM expense_splits s
                    JOIN expenses e ON e.id = s.expense_id AND e.group_id = s.group_id
                   WHERE s.group_id = $1 AND s.member_id = $2 AND e.deleted_at IS NULL), 0)::text
           AS my_share`,
      [groupId, member.id],
    );
    return {
      group_id: groupId,
      group_total: rows[0].group_total,
      my_share: rows[0].my_share,
      my_member_id: member.id,
    };
  });
}

/** GET /groups/{id}/balances — session + ACTIVE membership (Phase 2 contract). */
export async function getGroupBalances(
  userId: string,
  groupId: string,
): Promise<PublicGroupBalances> {
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const { members, paidByMember, shareByMember, balances } = await aggregateGroupBalances(
      client,
      groupId,
    );

    let total = 0n;
    const list: PublicMemberBalance[] = members.map((m) => {
      const balance = balances.get(m.id) ?? 0n;
      total += balance;
      return {
        member_id: m.id,
        display_name: m.display_name,
        member_type: m.member_type,
        status: m.status,
        paid_total: Number(paidByMember.get(m.id) ?? 0n),
        share_total: Number(shareByMember.get(m.id) ?? 0n),
        balance: Number(balance),
      };
    });
    if (total !== 0n) {
      // Cannot happen while the Phase 3 deferred triggers hold (Σ payers =
      // Σ splits per expense); log loudly rather than hide a broken total.
      logger.error("balance invariant violated: Σ balances ≠ 0", {
        group_id: groupId,
        total: total.toString(),
      });
    }
    return { group_id: groupId, balances: list, total: Number(total) };
  });
}
