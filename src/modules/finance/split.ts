import { FinanceError } from "./errors";

/**
 * Deterministic Largest Remainder splitting — docs/financial-rules.md §2.
 *
 * Pure function, BigInt only (constitution P1/P2). Given a total `T` and
 * integer weights `w ≥ 0` with `W = Σw > 0`:
 *   base = floor(T·w / W),  rem = (T·w) mod W,  left = T − Σbase.
 * The `left` extra Tomans go one each to the largest remainders; ties are
 * broken by ascending member_id. Zero-weight members always receive 0:
 * their remainder is 0 and `left` is provably smaller than the number of
 * members with a positive remainder, so they are never reached.
 *
 * Guarantees: Σ share = T exactly; every share differs from the exact
 * rational share by less than 1 Toman; the output is sorted by member_id
 * ascending and independent of the input order.
 *
 * Negative totals (an extension — financial-rules only defines T ≥ 0)
 * distribute the magnitude and negate every share.
 */

export interface WeightedMember {
  memberId: string;
  weight: bigint;
}

export interface MemberShare {
  memberId: string;
  share: bigint;
}

export function splitLargestRemainder(total: bigint, weights: WeightedMember[]): MemberShare[] {
  if (weights.length === 0) {
    throw new FinanceError("EMPTY_PARTICIPANTS", "at least one weighted member is required");
  }
  const seen = new Set<string>();
  let totalWeight = 0n;
  for (const entry of weights) {
    if (seen.has(entry.memberId)) {
      throw new FinanceError("DUPLICATE_MEMBER", `duplicate member id: ${entry.memberId}`);
    }
    seen.add(entry.memberId);
    if (entry.weight < 0n) {
      throw new FinanceError("INVALID_WEIGHTS", "weights must be non-negative integers");
    }
    totalWeight += entry.weight;
  }
  if (totalWeight === 0n) {
    throw new FinanceError("INVALID_WEIGHTS", "the sum of weights must be positive");
  }

  if (total < 0n) {
    return splitLargestRemainder(-total, weights).map((s) => ({
      memberId: s.memberId,
      share: -s.share,
    }));
  }

  const parts = weights.map((entry) => {
    const product = total * entry.weight;
    return {
      memberId: entry.memberId,
      base: product / totalWeight,
      remainder: product % totalWeight,
    };
  });

  let left = total;
  for (const part of parts) left -= part.base;

  // Largest remainder first; ties by member_id ascending (financial-rules §2.3).
  const byRemainder = [...parts].sort((a, b) => {
    if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
    return a.memberId < b.memberId ? -1 : 1;
  });

  // `left` < number of positive remainders ≤ parts.length, so the Number
  // conversion is exact and every boosted member has remainder > 0.
  const boosted = new Set<string>();
  const extraCount = Number(left);
  for (let i = 0; i < extraCount; i++) {
    boosted.add(byRemainder[i].memberId);
  }

  return parts
    .map((part) => ({
      memberId: part.memberId,
      share: part.base + (boosted.has(part.memberId) ? 1n : 0n),
    }))
    .sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
}
