import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { splitLargestRemainder, suggestSettlements, type MemberBalance } from "@/modules/finance";

/**
 * Property-based tests for the finance core — docs/test-plan.md §3,
 * properties 1–4 and 9 (the ones that apply to splitLargestRemainder) and
 * property 8 (suggestSettlements). Member ids are zero-padded indices so
 * lexicographic order (the tie-break order) matches generation order.
 */

const MAX_TOTAL = 100_000_000n; // MAX_EXPENSE_TOTAL (financial-rules §1)

function memberId(i: number): string {
  return `m${String(i).padStart(4, "0")}`;
}

/** Random weight list with at least one positive weight. */
const weightsArb = fc
  .array(fc.bigInt({ min: 0n, max: 1000n }), { minLength: 1, maxLength: 12 })
  .filter((ws) => ws.some((w) => w > 0n))
  .map((ws) => ws.map((weight, i) => ({ memberId: memberId(i), weight })));

const totalArb = fc.bigInt({ min: 0n, max: MAX_TOTAL });

describe("splitLargestRemainder — properties (test-plan §3)", () => {
  it("property 1: Σ share = T exactly, for any total and weights", () => {
    fc.assert(
      fc.property(totalArb, weightsArb, (total, weights) => {
        const result = splitLargestRemainder(total, weights);
        const sum = result.reduce((acc, r) => acc + r.share, 0n);
        expect(sum).toBe(total);
        expect(result).toHaveLength(weights.length);
      }),
      { numRuns: 1000 },
    );
  });

  it("property 2: every share ≥ 0 and a zero weight always yields share 0", () => {
    fc.assert(
      fc.property(totalArb, weightsArb, (total, weights) => {
        const result = splitLargestRemainder(total, weights);
        const byId = new Map(result.map((r) => [r.memberId, r.share]));
        for (const w of weights) {
          const share = byId.get(w.memberId);
          expect(share).not.toBeUndefined();
          expect(share!).toBeGreaterThanOrEqual(0n);
          if (w.weight === 0n) expect(share).toBe(0n);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("property 3: |share − exact rational share| < 1 Toman", () => {
    fc.assert(
      fc.property(totalArb, weightsArb, (total, weights) => {
        const W = weights.reduce((acc, w) => acc + w.weight, 0n);
        const result = splitLargestRemainder(total, weights);
        const byId = new Map(result.map((r) => [r.memberId, r.share]));
        for (const w of weights) {
          const share = byId.get(w.memberId)!;
          // |share − T·w/W| < 1  ⇔  |share·W − T·w| < W  (exact BigInt check)
          const diff = share * W - total * w.weight;
          const abs = diff < 0n ? -diff : diff;
          expect(abs).toBeLessThan(W);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("property 4: the result is independent of the input list order", () => {
    fc.assert(
      fc.property(
        totalArb,
        weightsArb,
        fc.integer({ min: 0, max: 100000 }),
        (total, weights, seed) => {
          const shuffled = [...weights];
          // Deterministic Fisher–Yates with a simple LCG seeded by fast-check.
          let s = seed >>> 0;
          const rand = () => {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 2 ** 32;
          };
          for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(rand() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
          }
          expect(splitLargestRemainder(total, shuffled)).toEqual(
            splitLargestRemainder(total, weights),
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it("property 9: BigInt safety — huge totals/weights far beyond MAX_SAFE_INTEGER stay exact", () => {
    const hugeTotal = fc.bigInt({ min: 2n ** 60n, max: 2n ** 80n });
    const hugeWeights = fc
      .array(fc.bigInt({ min: 0n, max: 2n ** 40n }), { minLength: 1, maxLength: 8 })
      .filter((ws) => ws.some((w) => w > 0n))
      .map((ws) => ws.map((weight, i) => ({ memberId: memberId(i), weight })));
    fc.assert(
      fc.property(hugeTotal, hugeWeights, (total, weights) => {
        const result = splitLargestRemainder(total, weights);
        const sum = result.reduce((acc, r) => acc + r.share, 0n);
        expect(sum).toBe(total);
        // Determinism at this scale too.
        expect(splitLargestRemainder(total, weights)).toEqual(result);
      }),
      { numRuns: 200 },
    );
  });
});

/**
 * Random balance sets with Σ exactly 0: draw n−1 free balances and set the
 * last one to the negation of their sum, so the invariant of
 * financial-rules §۶ holds by construction.
 */
const balancesArb: fc.Arbitrary<MemberBalance[]> = fc
  .array(fc.bigInt({ min: -100_000n, max: 100_000n }), { minLength: 1, maxLength: 10 })
  .map((amounts) => {
    const adjusted = [...amounts];
    const rest = adjusted.slice(0, -1).reduce((a, b) => a + b, 0n);
    adjusted[adjusted.length - 1] = -rest;
    return adjusted.map((balance, i) => ({ memberId: memberId(i), balance }));
  });

describe("suggestSettlements — properties (test-plan §3)", () => {
  it("property 8: applying the suggestions zeroes every balance exactly", () => {
    fc.assert(
      fc.property(balancesArb, (balances) => {
        const suggestions = suggestSettlements(balances);
        const map = new Map(balances.map((b) => [b.memberId, b.balance]));
        for (const s of suggestions) {
          // ADR-003 application: payer (from, the debtor) rises, receiver falls.
          map.set(s.fromMemberId, map.get(s.fromMemberId)! + s.amount);
          map.set(s.toMemberId, map.get(s.toMemberId)! - s.amount);
        }
        for (const value of map.values()) expect(value).toBe(0n);
      }),
      { numRuns: 1000 },
    );
  });

  it("produces at most n−1 transfers (n = non-zero balances), each positive and debtor→creditor", () => {
    fc.assert(
      fc.property(balancesArb, (balances) => {
        const suggestions = suggestSettlements(balances);
        const nonZero = balances.filter((b) => b.balance !== 0n).length;
        expect(suggestions.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
        const byId = new Map(balances.map((b) => [b.memberId, b.balance]));
        for (const s of suggestions) {
          expect(s.amount).toBeGreaterThan(0n);
          expect(s.fromMemberId).not.toBe(s.toMemberId);
          expect(byId.get(s.fromMemberId)!).toBeLessThan(0n);
          expect(byId.get(s.toMemberId)!).toBeGreaterThan(0n);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it("is deterministic and independent of the input order", () => {
    fc.assert(
      fc.property(balancesArb, fc.integer({ min: 0, max: 100000 }), (balances, seed) => {
        const first = suggestSettlements(balances);
        expect(suggestSettlements(balances)).toEqual(first);
        const shuffled = [...balances];
        let s = seed >>> 0;
        const rand = () => {
          s = (s * 1664525 + 1013904223) >>> 0;
          return s / 2 ** 32;
        };
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        expect(suggestSettlements(shuffled)).toEqual(first);
      }),
      { numRuns: 300 },
    );
  });
});
