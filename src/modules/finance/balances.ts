import { FinanceError } from "./errors";

/**
 * Balances — docs/financial-rules.md §6, ADR-003.
 *
 *   balance[m] = Σ paid[m]  (non-deleted expenses)
 *              − Σ share[m] (non-deleted expenses)
 *              + Σ settlements_received[m] (active settlements only)
 *              − Σ settlements_sent[m]     (active settlements only)
 *
 * Positive = creditor (طلبکار), negative = debtor (بدهکار). Balances are
 * ALWAYS computed from records and never stored (constitution P4); this
 * pure function is the only place the formula lives (P1). Invariant: for
 * consistent aggregates (every expense's Σ payers = Σ splits, enforced by
 * the Phase 3 deferred triggers; every settlement contributes equally to
 * both sides) Σ balances over all members is exactly 0.
 *
 * Settlement aggregates (Phase 5 plugs in without a signature change —
 * until then callers omit them and they default to 0n). ADR-003 +
 * financial-rules §۷ pin the EFFECT: an active settlement from payer to
 * receiver INCREASES the payer's balance and DECREASES the receiver's
 * (the debtor pays, their debt shrinks; the creditor is paid, their claim
 * shrinks). The aggregates are therefore defined over balance movement:
 *   settlementsReceived[m] = Σ amount of active settlements where m is
 *                            the PAYER (m "receives" balance), and
 *   settlementsSent[m]     = Σ amount of active settlements where m is
 *                            the RECEIVER (m "sends" balance away).
 * Phase 5's SQL aggregation must follow exactly this mapping.
 */

export interface MemberTotals {
  memberId: string;
  /** Σ expense_payers.amount over the group's non-deleted expenses. */
  paid: bigint;
  /** Σ expense_splits.share_amount over the group's non-deleted expenses. */
  share: bigint;
  /** Σ active-settlement amounts where this member is the payer (ADR-003). */
  settlementsReceived?: bigint;
  /** Σ active-settlement amounts where this member is the receiver (ADR-003). */
  settlementsSent?: bigint;
}

export interface MemberBalance {
  memberId: string;
  balance: bigint;
}

export function computeBalances(totals: MemberTotals[]): MemberBalance[] {
  const seen = new Set<string>();
  const result: MemberBalance[] = [];
  for (const entry of totals) {
    if (seen.has(entry.memberId)) {
      throw new FinanceError("DUPLICATE_MEMBER", `duplicate member id: ${entry.memberId}`);
    }
    seen.add(entry.memberId);
    const balance =
      entry.paid - entry.share + (entry.settlementsReceived ?? 0n) - (entry.settlementsSent ?? 0n);
    result.push({ memberId: entry.memberId, balance });
  }
  return result.sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
}
