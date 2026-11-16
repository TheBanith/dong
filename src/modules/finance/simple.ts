import { FinanceError } from "./errors";
import { splitLargestRemainder, type MemberShare } from "./split";

/**
 * Simple expense splits — docs/financial-rules.md §3.
 *
 *   EQUAL    LR with weight 1 for every selected participant (a subset of
 *            the group is allowed).
 *   SHARES   LR with the given integer weights.
 *   PERCENT  LR with weight = percent. Member percents are INTEGERS in
 *            [0, 100] summing to exactly 100 (financial-rules §1/§3 —
 *            permille ‰ exists only for itemized adjustments, Phase 7).
 *   EXACT    No computation: the amounts must sum exactly to the total.
 *   ITEMIZED Phase 7 (feature 006) — rejected here.
 *
 * The total must satisfy 0 < total ≤ MAX_EXPENSE_TOTAL (financial-rules
 * §1/§10.2); the cap defaults to 100,000,000 Toman and can be overridden
 * by the caller (EXP-8: the cap is configuration, never shown in the UI).
 */

export type Toman = bigint;

export const DEFAULT_MAX_EXPENSE_TOTAL: Toman = 100_000_000n;

export type SimpleSplitMethod = "EQUAL" | "SHARES" | "PERCENT" | "EXACT";

export interface SimpleSplitParticipant {
  memberId: string;
  /** SHARES only: integer weight (bigint). */
  weight?: bigint;
  /** PERCENT only: integer percent in [0, 100]; all percents sum to 100. */
  percent?: number;
  /** EXACT only: the member's exact share amount. */
  amount?: bigint;
}

export interface SimpleSplitInput {
  total: Toman;
  method: SimpleSplitMethod | "ITEMIZED";
  participants: SimpleSplitParticipant[];
  /** Overrides DEFAULT_MAX_EXPENSE_TOTAL (e.g. from environment config). */
  maxTotal?: Toman;
}

export function computeSimpleSplit(input: SimpleSplitInput): MemberShare[] {
  const maxTotal = input.maxTotal ?? DEFAULT_MAX_EXPENSE_TOTAL;
  if (input.total <= 0n || input.total > maxTotal) {
    throw new FinanceError(
      "AMOUNT_NOT_ALLOWED",
      "the total must be positive and within the allowed maximum",
    );
  }
  if (input.participants.length === 0) {
    throw new FinanceError("EMPTY_PARTICIPANTS", "at least one participant is required");
  }
  const seen = new Set<string>();
  for (const participant of input.participants) {
    if (seen.has(participant.memberId)) {
      throw new FinanceError("DUPLICATE_MEMBER", `duplicate member id: ${participant.memberId}`);
    }
    seen.add(participant.memberId);
  }

  if (input.method === "EQUAL") {
    return splitLargestRemainder(
      input.total,
      input.participants.map((p) => ({ memberId: p.memberId, weight: 1n })),
    );
  }

  if (input.method === "SHARES") {
    const weights = input.participants.map((p) => {
      if (p.weight === undefined) {
        throw new FinanceError("INVALID_WEIGHTS", "a weight is required for SHARES splits");
      }
      return { memberId: p.memberId, weight: p.weight };
    });
    return splitLargestRemainder(input.total, weights);
  }

  if (input.method === "PERCENT") {
    let percentSum = 0;
    const weights = input.participants.map((p) => {
      if (
        p.percent === undefined ||
        !Number.isInteger(p.percent) ||
        p.percent < 0 ||
        p.percent > 100
      ) {
        throw new FinanceError(
          "PERCENT_SUM_INVALID",
          "percents must be integers between 0 and 100 summing to exactly 100",
        );
      }
      percentSum += p.percent;
      return { memberId: p.memberId, weight: BigInt(p.percent) };
    });
    if (percentSum !== 100) {
      throw new FinanceError("PERCENT_SUM_INVALID", "percents must sum to exactly 100");
    }
    return splitLargestRemainder(input.total, weights);
  }

  if (input.method === "EXACT") {
    let sum = 0n;
    const result = input.participants.map((p) => {
      if (p.amount === undefined || p.amount < 0n) {
        throw new FinanceError(
          "INVALID_AMOUNT",
          "exact amounts are required and must be non-negative",
        );
      }
      sum += p.amount;
      return { memberId: p.memberId, share: p.amount };
    });
    if (sum !== input.total) {
      throw new FinanceError("SUM_MISMATCH", "exact amounts must sum to the total");
    }
    return result.sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
  }

  // ITEMIZED is feature 006 (Phase 7); the simple engine refuses it.
  throw new FinanceError(
    "ITEMIZED_NOT_IMPLEMENTED",
    "itemized expenses are not supported by the simple split engine",
  );
}
