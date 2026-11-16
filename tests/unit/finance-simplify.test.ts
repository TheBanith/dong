import { describe, expect, it } from "vitest";

import {
  FinanceError,
  suggestSettlements,
  type MemberBalance,
  type SettlementSuggestion,
} from "@/modules/finance";

/**
 * Unit tests for suggestSettlements (Simplify Debts) —
 * docs/financial-rules.md §۸ (greedy algorithm, display-only) read with
 * §۷ (the golden balances A +40,000 / B −10,000 / C −30,000 from §۵/§۶),
 * and docs/test-plan.md §۲. Written before the implementation (TDD,
 * constitution working rule 2).
 *
 * Algorithm (§۸): debtors sorted by |balance| DESC (ties: member_id ASC),
 * creditors by balance DESC (ties: member_id ASC); repeatedly move
 * min(|largest debtor|, largest creditor) from the largest debtor to the
 * largest creditor, re-sorting after each transfer. At most n−1 transfers
 * for n non-zero balances; the greedy result is not guaranteed to be the
 * absolute minimum (stated in the product docs).
 */

function bal(memberId: string, balance: bigint): MemberBalance {
  return { memberId, balance };
}

function sug(fromMemberId: string, toMemberId: string, amount: bigint): SettlementSuggestion {
  return { fromMemberId, toMemberId, amount };
}

/** Applies suggestions the way a recorded settlement moves balances
 *  (ADR-003: the payer's balance rises, the receiver's falls). */
function applyAll(
  balances: MemberBalance[],
  suggestions: SettlementSuggestion[],
): Map<string, bigint> {
  const map = new Map(balances.map((b) => [b.memberId, b.balance]));
  for (const s of suggestions) {
    map.set(s.fromMemberId, map.get(s.fromMemberId)! + s.amount);
    map.set(s.toMemberId, map.get(s.toMemberId)! - s.amount);
  }
  return map;
}

describe("suggestSettlements — golden example (financial-rules §۷/§۸)", () => {
  it("A +40,000 / B −10,000 / C −30,000 → [C→A 30,000, B→A 10,000]", () => {
    const result = suggestSettlements([bal("A", 40_000n), bal("B", -10_000n), bal("C", -30_000n)]);
    // C is the largest debtor, so C settles with A first (§۸ step 2).
    expect(result).toEqual([sug("C", "A", 30_000n), sug("B", "A", 10_000n)]);
    const after = applyAll([bal("A", 40_000n), bal("B", -10_000n), bal("C", -30_000n)], result);
    expect([...after.values()]).toEqual([0n, 0n, 0n]);
  });

  it("is independent of the input order (deterministic, P2)", () => {
    const forward = suggestSettlements([bal("A", 40_000n), bal("B", -10_000n), bal("C", -30_000n)]);
    const reversed = suggestSettlements([
      bal("C", -30_000n),
      bal("B", -10_000n),
      bal("A", 40_000n),
    ]);
    expect(reversed).toEqual(forward);
  });
});

describe("suggestSettlements — algorithm (§۸)", () => {
  it("a single debtor/creditor pair yields one transfer", () => {
    expect(suggestSettlements([bal("A", 5_000n), bal("B", -5_000n)])).toEqual([
      sug("B", "A", 5_000n),
    ]);
  });

  it("breaks debtor ties by member_id ascending", () => {
    // Two equal debtors (m3, m5) and one creditor: m3 pays first.
    const result = suggestSettlements([
      bal("m9", 20_000n),
      bal("m5", -10_000n),
      bal("m3", -10_000n),
    ]);
    expect(result).toEqual([sug("m3", "m9", 10_000n), sug("m5", "m9", 10_000n)]);
  });

  it("breaks creditor ties by member_id ascending", () => {
    const result = suggestSettlements([
      bal("m2", 10_000n),
      bal("m1", 10_000n),
      bal("m3", -20_000n),
    ]);
    expect(result).toEqual([sug("m3", "m1", 10_000n), sug("m3", "m2", 10_000n)]);
  });

  it("re-sorts after each transfer and stays within n−1 transfers", () => {
    // Creditors B 30,000 / A 5,000; debtors C −20,000 / D −15,000.
    // 1) C→B 20,000 (B left 10,000) · 2) D→B 10,000 (D left 5,000) · 3) D→A 5,000.
    const balances = [bal("A", 5_000n), bal("B", 30_000n), bal("C", -20_000n), bal("D", -15_000n)];
    const result = suggestSettlements(balances);
    expect(result).toEqual([sug("C", "B", 20_000n), sug("D", "B", 10_000n), sug("D", "A", 5_000n)]);
    expect(result.length).toBeLessThanOrEqual(3); // n − 1 for n = 4
    const after = applyAll(balances, result);
    expect([...after.values()].every((v) => v === 0n)).toBe(true);
  });

  it("zero-balance members never appear in the output", () => {
    const result = suggestSettlements([bal("A", 7_000n), bal("B", 0n), bal("C", -7_000n)]);
    expect(result).toEqual([sug("C", "A", 7_000n)]);
  });

  it("does not mutate its input", () => {
    const input = [bal("A", 40_000n), bal("B", -10_000n), bal("C", -30_000n)];
    const snapshot = input.map((b) => ({ ...b }));
    suggestSettlements(input);
    expect(input).toEqual(snapshot);
  });
});

describe("suggestSettlements — degenerate and invalid inputs", () => {
  it("empty input → no suggestions", () => {
    expect(suggestSettlements([])).toEqual([]);
  });

  it("all-zero balances → no suggestions", () => {
    expect(suggestSettlements([bal("A", 0n), bal("B", 0n)])).toEqual([]);
  });

  it("a single zero-balance member → no suggestions", () => {
    expect(suggestSettlements([bal("A", 0n)])).toEqual([]);
  });

  it("Σ balances ≠ 0 → FinanceError SUM_MISMATCH", () => {
    expect(() => suggestSettlements([bal("A", 100n), bal("B", -50n)])).toThrowError(FinanceError);
    try {
      suggestSettlements([bal("A", 100n), bal("B", -50n)]);
      expect.unreachable();
    } catch (err) {
      expect((err as FinanceError).code).toBe("SUM_MISMATCH");
    }
  });

  it("duplicate member ids → FinanceError DUPLICATE_MEMBER", () => {
    try {
      suggestSettlements([bal("A", 100n), bal("A", -100n)]);
      expect.unreachable();
    } catch (err) {
      expect((err as FinanceError).code).toBe("DUPLICATE_MEMBER");
    }
  });
});
