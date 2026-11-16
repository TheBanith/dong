import type { PoolClient } from "pg";

import { withUserTransaction } from "@/db/transactions";
import { logger } from "@/lib/logger";
import { computeBalances, type MemberTotals } from "@/modules/finance";
import { MEMBER_COLUMNS, resolveMembership, type MemberRow } from "@/modules/groups/membership";

/**
 * Balances service (BAL-1..4, feature 004). Balances are ALWAYS computed
 * from records and never stored (constitution P4): SQL only aggregates the
 * paid / share sums over the group's NON-DELETED expenses; the balance
 * formula itself lives exclusively in src/modules/finance (P1).
 *
 * Settlements (Phase 5) are not aggregated yet — the settlements table
 * does not exist; `computeBalances` defaults those aggregates to 0n and
 * Phase 5 will add the two SUM queries here without touching the finance
 * signature (see the ADR-003 aggregate mapping in finance/balances.ts).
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

interface SumRow {
  member_id: string;
  total: string;
}

async function sumByMember(
  client: PoolClient,
  table: "expense_payers" | "expense_splits",
  column: "amount" | "share_amount",
  groupId: string,
): Promise<Map<string, bigint>> {
  const { rows } = await client.query<SumRow>(
    `SELECT child.member_id, COALESCE(SUM(child.${column}), 0)::text AS total
       FROM ${table} child
       JOIN expenses e ON e.id = child.expense_id AND e.group_id = child.group_id
      WHERE child.group_id = $1 AND e.deleted_at IS NULL
      GROUP BY child.member_id`,
    [groupId],
  );
  return new Map(rows.map((r) => [r.member_id, BigInt(r.total)]));
}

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
  const { rows: members } = await client.query<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM group_members WHERE group_id = $1 ORDER BY created_at ASC`,
    [groupId],
  );
  const [paidByMember, shareByMember] = await Promise.all([
    sumByMember(client, "expense_payers", "amount", groupId),
    sumByMember(client, "expense_splits", "share_amount", groupId),
  ]);
  const totals: MemberTotals[] = members.map((m) => ({
    memberId: m.id,
    paid: paidByMember.get(m.id) ?? 0n,
    share: shareByMember.get(m.id) ?? 0n,
  }));
  const balances = new Map(computeBalances(totals).map((b) => [b.memberId, b.balance]));
  return { members, paidByMember, shareByMember, balances };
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
