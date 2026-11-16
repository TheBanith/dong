import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeBalances,
  computeSimpleSplit,
  FinanceError,
  splitLargestRemainder,
  type MemberTotals,
} from "@/modules/finance";

/**
 * Golden + property tests for computeBalances — docs/financial-rules.md §6
 * (formula + the Σ = 0 invariant), ADR-003 (settlement effect), and
 * test-plan §۳ properties 5 and 7. Written before/with the implementation
 * (TDD, constitution working rule 2).
 *
 * The golden scenario (expenses e1–e4 over members A, B, C):
 *   e1: A pays 90,000 — EQUAL            → shares 30,000 / 30,000 / 30,000
 *   e2: B pays 60,000 — EQUAL            → shares 20,000 / 20,000 / 20,000
 *   e3: A pays 20,000 + B pays 10,000 (multi-payer, total 30,000) — EQUAL
 *                                        → shares 10,000 / 10,000 / 10,000
 *   e4: C pays 60,000 — SHARES 1:2:3     → shares 10,000 / 20,000 / 30,000
 * Aggregates: paid  A 110,000 · B 70,000 · C 60,000
 *             share A  70,000 · B 80,000 · C 90,000
 * Balances:   A +40,000 (creditor) · B −10,000 · C −30,000 · Σ = 0.
 */

function balancesById(totals: MemberTotals[]): Record<string, bigint> {
  return Object.fromEntries(computeBalances(totals).map((b) => [b.memberId, b.balance]));
}

const GOLDEN_TOTALS: MemberTotals[] = [
  { memberId: "A", paid: 110_000n, share: 70_000n },
  { memberId: "B", paid: 70_000n, share: 80_000n },
  { memberId: "C", paid: 60_000n, share: 90_000n },
];

describe("computeBalances — golden scenario (financial-rules §5/§6)", () => {
  it("reproduces A +40,000 / B −10,000 / C −30,000 from the aggregates", () => {
    expect(balancesById(GOLDEN_TOTALS)).toEqual({ A: 40_000n, B: -10_000n, C: -30_000n });
  });

  it("reproduces the same result when shares are derived expense-by-expense (e1–e4)", () => {
    const paid = new Map<string, bigint>([
      ["A", 0n],
      ["B", 0n],
      ["C", 0n],
    ]);
    const share = new Map<string, bigint>([
      ["A", 0n],
      ["B", 0n],
      ["C", 0n],
    ]);
    const addExpense = (
      payers: { memberId: string; amount: bigint }[],
      splits: { memberId: string; share: bigint }[],
    ) => {
      for (const p of payers) paid.set(p.memberId, paid.get(p.memberId)! + p.amount);
      for (const s of splits) share.set(s.memberId, share.get(s.memberId)! + s.share);
    };

    addExpense(
      [{ memberId: "A", amount: 90_000n }],
      computeSimpleSplit({
        total: 90_000n,
        method: "EQUAL",
        participants: [{ memberId: "A" }, { memberId: "B" }, { memberId: "C" }],
      }),
    );
    addExpense(
      [{ memberId: "B", amount: 60_000n }],
      computeSimpleSplit({
        total: 60_000n,
        method: "EQUAL",
        participants: [{ memberId: "A" }, { memberId: "B" }, { memberId: "C" }],
      }),
    );
    addExpense(
      [
        { memberId: "A", amount: 20_000n },
        { memberId: "B", amount: 10_000n },
      ],
      computeSimpleSplit({
        total: 30_000n,
        method: "EQUAL",
        participants: [{ memberId: "A" }, { memberId: "B" }, { memberId: "C" }],
      }),
    );
    addExpense(
      [{ memberId: "C", amount: 60_000n }],
      computeSimpleSplit({
        total: 60_000n,
        method: "SHARES",
        participants: [
          { memberId: "A", weight: 1n },
          { memberId: "B", weight: 2n },
          { memberId: "C", weight: 3n },
        ],
      }),
    );

    const totals: MemberTotals[] = ["A", "B", "C"].map((memberId) => ({
      memberId,
      paid: paid.get(memberId)!,
      share: share.get(memberId)!,
    }));
    expect(balancesById(totals)).toEqual({ A: 40_000n, B: -10_000n, C: -30_000n });
  });

  it("sums to exactly zero", () => {
    const sum = computeBalances(GOLDEN_TOTALS).reduce((acc, b) => acc + b.balance, 0n);
    expect(sum).toBe(0n);
  });
});

describe("computeBalances — settlements (ADR-003)", () => {
  it("a settlement raises the payer's balance and lowers the receiver's", () => {
    // C (debtor, −30,000) pays A (creditor, +40,000) 30,000: C settles to 0,
    // A's claim drops to +10,000. Per ADR-003 the payer's settlements land
    // in `settlementsReceived` and the receiver's in `settlementsSent`.
    const totals: MemberTotals[] = [
      { memberId: "A", paid: 110_000n, share: 70_000n, settlementsSent: 30_000n },
      { memberId: "B", paid: 70_000n, share: 80_000n },
      { memberId: "C", paid: 60_000n, share: 90_000n, settlementsReceived: 30_000n },
    ];
    expect(balancesById(totals)).toEqual({ A: 10_000n, B: -10_000n, C: 0n });
  });

  it("settlement aggregates default to zero when omitted", () => {
    expect(balancesById([{ memberId: "A", paid: 5n, share: 5n }])).toEqual({ A: 0n });
    expect(balancesById([{ memberId: "A", paid: 0n, share: 0n, settlementsReceived: 7n }])).toEqual(
      { A: 7n },
    );
    expect(balancesById([{ memberId: "A", paid: 0n, share: 0n, settlementsSent: 7n }])).toEqual({
      A: -7n,
    });
  });
});

describe("computeBalances — structure", () => {
  it("empty input → empty result", () => {
    expect(computeBalances([])).toEqual([]);
  });

  it("output is sorted by member_id, independent of input order", () => {
    const result = computeBalances([
      { memberId: "C", paid: 0n, share: 30_000n },
      { memberId: "A", paid: 40_000n, share: 0n },
      { memberId: "B", paid: 0n, share: 10_000n },
    ]);
    expect(result.map((b) => b.memberId)).toEqual(["A", "B", "C"]);
  });

  it("a duplicate member id is rejected", () => {
    expect(() =>
      computeBalances([
        { memberId: "A", paid: 1n, share: 0n },
        { memberId: "A", paid: 2n, share: 0n },
      ]),
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_MEMBER" }));
    expect(() =>
      computeBalances([
        { memberId: "A", paid: 1n, share: 0n },
        { memberId: "A", paid: 2n, share: 0n },
      ]),
    ).toThrowError(FinanceError);
  });
});

describe("computeBalances — property: Σ balances = 0 (test-plan §3, properties 5 & 7)", () => {
  const MEMBERS = ["m1", "m2", "m3", "m4", "m5"];

  const weightsArb = fc.array(fc.bigInt({ min: 0n, max: 9n }), {
    minLength: MEMBERS.length,
    maxLength: MEMBERS.length,
  });

  function withPositive(weights: bigint[]): bigint[] {
    return weights.some((w) => w > 0n) ? weights : [1n, ...weights.slice(1)];
  }

  it("random consistent expense sets + settlement pairs always sum to zero and match direct arithmetic", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            total: fc.bigInt({ min: 1n, max: 1_000_000n }),
            payerWeights: weightsArb,
            shareWeights: weightsArb,
          }),
          { maxLength: 12 },
        ),
        fc.array(
          fc.record({
            from: fc.integer({ min: 0, max: MEMBERS.length - 1 }),
            to: fc.integer({ min: 0, max: MEMBERS.length - 1 }),
            amount: fc.bigInt({ min: 1n, max: 500_000n }),
          }),
          { maxLength: 6 },
        ),
        (expenses, settlements) => {
          const paid = new Map(MEMBERS.map((m) => [m, 0n]));
          const share = new Map(MEMBERS.map((m) => [m, 0n]));
          const received = new Map(MEMBERS.map((m) => [m, 0n]));
          const sent = new Map(MEMBERS.map((m) => [m, 0n]));

          for (const e of expenses) {
            const payers = splitLargestRemainder(
              e.total,
              withPositive(e.payerWeights).map((weight, i) => ({
                memberId: MEMBERS[i],
                weight,
              })),
            );
            const splits = splitLargestRemainder(
              e.total,
              withPositive(e.shareWeights).map((weight, i) => ({
                memberId: MEMBERS[i],
                weight,
              })),
            );
            for (const p of payers) paid.set(p.memberId, paid.get(p.memberId)! + p.share);
            for (const s of splits) share.set(s.memberId, share.get(s.memberId)! + s.share);
          }
          for (const s of settlements) {
            if (s.from === s.to) continue;
            // ADR-003 mapping: payer → settlementsReceived, receiver → settlementsSent.
            const payer = MEMBERS[s.from];
            const receiver = MEMBERS[s.to];
            received.set(payer, received.get(payer)! + s.amount);
            sent.set(receiver, sent.get(receiver)! + s.amount);
          }

          const totals: MemberTotals[] = MEMBERS.map((memberId) => ({
            memberId,
            paid: paid.get(memberId)!,
            share: share.get(memberId)!,
            settlementsReceived: received.get(memberId)!,
            settlementsSent: sent.get(memberId)!,
          }));

          const result = computeBalances(totals);
          // Invariant: Σ = 0 exactly.
          expect(result.reduce((acc, b) => acc + b.balance, 0n)).toBe(0n);
          // And every balance equals the independently accumulated expectation.
          for (const b of result) {
            const expected =
              paid.get(b.memberId)! -
              share.get(b.memberId)! +
              received.get(b.memberId)! -
              sent.get(b.memberId)!;
            expect(b.balance).toBe(expected);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });
});
