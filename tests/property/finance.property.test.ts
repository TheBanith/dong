import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeItemized,
  FinanceError,
  splitLargestRemainder,
  suggestSettlements,
  type ItemizedInput,
  type MemberBalance,
} from "@/modules/finance";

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

/**
 * Property 6 (test-plan §3): a random ITEMIZED expense satisfies
 * Σ share = total and total = net + service + tax + tip, and no final
 * share is negative. The generator keeps inputs "sane": the discount is
 * at most half the subtotal (so net > 0 and the total is positive). An
 * EQUAL discount can still exceed a tiny item share of one participant
 * (net share < 0) — the engine rejects exactly that case with
 * NEGATIVE_NET_SHARE, so those generated inputs are skipped via fc.pre.
 */
const itemizedInputArb: fc.Arbitrary<ItemizedInput> = fc
  .integer({ min: 1, max: 5 })
  .chain((memberCount) => {
    const ids = Array.from({ length: memberCount }, (_, i) => memberId(i));
    const itemArb = fc.record({
      lineTotal: fc.bigInt({ min: 1n, max: 1_000_000n }),
      assignees: fc
        .subarray(ids, { minLength: 1 })
        .chain((subset) =>
          fc.tuple(
            fc.constant(subset),
            fc.array(fc.bigInt({ min: 1n, max: 5n }), {
              minLength: subset.length,
              maxLength: subset.length,
            }),
          ),
        ),
    });
    return fc
      .array(itemArb, { minLength: 1, maxLength: 6 })
      .chain((items) => {
        const subtotal = items.reduce((acc, item) => acc + item.lineTotal, 0n);
        const maxDiscount = subtotal / 2n;
        const adjustmentArb = fc.oneof(
          fc.constant([]),
          fc
            .subarray(["DISCOUNT", "SERVICE", "TAX", "TIP"] as const, { minLength: 1 })
            .chain((types) =>
              fc.tuple(
                ...types.map((type) =>
                  fc.record({
                    type: fc.constant(type),
                    mode: fc.constantFrom("PERCENT", "FIXED") as fc.Arbitrary<
                      "PERCENT" | "FIXED"
                    >,
                    permille: fc.bigInt({ min: 0n, max: type === "DISCOUNT" ? 500n : 1000n }),
                    fixed: fc.bigInt({
                      min: 0n,
                      max: type === "DISCOUNT" ? maxDiscount : 20_000n,
                    }),
                    splitType: fc.constantFrom("PROPORTIONAL", "EQUAL") as fc.Arbitrary<
                      "PROPORTIONAL" | "EQUAL"
                    >,
                  }),
                ),
              ),
            ),
        );
        return fc.tuple(fc.constant(items), adjustmentArb);
      })
      .map(([items, adjustments]) => ({
        items: items.map((item, i) => ({
          name: `item-${i}`,
          lineTotal: item.lineTotal,
          assignments: item.assignees[0].map((id, j) => ({
            memberId: id,
            weight: item.assignees[1][j],
          })),
        })),
        adjustments: adjustments.map((a) =>
          a.mode === "PERCENT"
            ? { type: a.type, mode: a.mode, valuePermille: a.permille, splitType: a.splitType }
            : { type: a.type, mode: a.mode, valueAmount: a.fixed, splitType: a.splitType },
        ),
      }));
  });

describe("computeItemized — properties (test-plan §3)", () => {
  it("property 6: Σ share = total and total = net + service + tax + tip", () => {
    fc.assert(
      fc.property(itemizedInputArb, (input) => {
        let result;
        try {
          result = computeItemized(input);
        } catch (err) {
          // Only the documented negative-net-share rejection may skip an
          // input; every other error fails the property.
          fc.pre(err instanceof FinanceError && err.code === "NEGATIVE_NET_SHARE");
          return;
        }
        const sum = result.shares.reduce((acc, s) => acc + s.share, 0n);
        expect(sum).toBe(result.total);
        const signedAdjustments = result.adjustments.reduce(
          (acc, a) => acc + (a.type === "DISCOUNT" ? -a.computedAmount : a.computedAmount),
          0n,
        );
        expect(result.subtotal + signedAdjustments).toBe(result.total);
        const serviceTaxTip = result.adjustments
          .filter((a) => a.type !== "DISCOUNT")
          .reduce((acc, a) => acc + a.computedAmount, 0n);
        expect(result.net + serviceTaxTip).toBe(result.total);
        for (const share of result.shares) {
          expect(share.share).toBeGreaterThanOrEqual(0n);
        }
        // Every participant appears exactly once in the final shares.
        expect(result.shares.map((s) => s.memberId)).toEqual(result.participants);
      }),
      { numRuns: 1000 },
    );
  });
});
