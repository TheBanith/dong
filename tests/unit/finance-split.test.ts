import { describe, expect, it } from "vitest";

import { FinanceError, splitLargestRemainder, type MemberShare } from "@/modules/finance";

/**
 * Golden tests for splitLargestRemainder — every example is taken VERBATIM
 * from docs/financial-rules.md §2 (the normative source). TDD: these were
 * written before the implementation (constitution working rule 2).
 */

function shares(result: MemberShare[]): Record<string, bigint> {
  return Object.fromEntries(result.map((r) => [r.memberId, r.share]));
}

describe("splitLargestRemainder — financial-rules §2 examples", () => {
  it("T=100001 among three equal weights (A<B<C) → 33334 / 33334 / 33333", () => {
    const result = splitLargestRemainder(100001n, [
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 1n },
      { memberId: "C", weight: 1n },
    ]);
    expect(shares(result)).toEqual({ A: 33334n, B: 33334n, C: 33333n });
  });

  it("T=10 with weights 1 and 2 → 3 / 7 (larger remainder wins the extra Toman)", () => {
    const result = splitLargestRemainder(10n, [
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 2n },
    ]);
    expect(shares(result)).toEqual({ A: 3n, B: 7n });
  });

  it("T=100000 among three equal weights → extra Toman to the smallest member_id", () => {
    const result = splitLargestRemainder(100000n, [
      { memberId: "m-c", weight: 1n },
      { memberId: "m-a", weight: 1n },
      { memberId: "m-b", weight: 1n },
    ]);
    expect(shares(result)).toEqual({ "m-a": 33334n, "m-b": 33333n, "m-c": 33333n });
  });
});

describe("splitLargestRemainder — edge cases", () => {
  it("zero-weight members always get 0 and never receive the extra Toman", () => {
    // T=5, weights A=0, B=1, C=1: bases 0/2/2, left=1, remainders 0/1/1 →
    // the extra goes to B (smaller id among positive remainders), never to A.
    const result = splitLargestRemainder(5n, [
      { memberId: "A", weight: 0n },
      { memberId: "B", weight: 1n },
      { memberId: "C", weight: 1n },
    ]);
    expect(shares(result)).toEqual({ A: 0n, B: 3n, C: 2n });
  });

  it("a single member receives the whole total", () => {
    expect(splitLargestRemainder(12345n, [{ memberId: "A", weight: 7n }])).toEqual([
      { memberId: "A", share: 12345n },
    ]);
  });

  it("zero total distributes as all zeros", () => {
    const result = splitLargestRemainder(0n, [
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 3n },
    ]);
    expect(shares(result)).toEqual({ A: 0n, B: 0n });
  });

  it("negative total distributes the magnitude and negates", () => {
    const result = splitLargestRemainder(-10n, [
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 2n },
    ]);
    expect(shares(result)).toEqual({ A: -3n, B: -7n });
  });

  it("output is sorted by member_id and independent of input order", () => {
    const a = splitLargestRemainder(100001n, [
      { memberId: "C", weight: 1n },
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 1n },
    ]);
    const b = splitLargestRemainder(100001n, [
      { memberId: "A", weight: 1n },
      { memberId: "B", weight: 1n },
      { memberId: "C", weight: 1n },
    ]);
    expect(a).toEqual(b);
    expect(a.map((r) => r.memberId)).toEqual(["A", "B", "C"]);
  });

  it("is deterministic: the same input twice gives identical output", () => {
    const input = [
      { memberId: "x", weight: 3n },
      { memberId: "y", weight: 5n },
      { memberId: "z", weight: 8n },
    ];
    expect(splitLargestRemainder(99991n, input)).toEqual(splitLargestRemainder(99991n, input));
  });

  it("rejects an empty weight list", () => {
    expect(() => splitLargestRemainder(100n, [])).toThrowError(
      expect.objectContaining({ code: "EMPTY_PARTICIPANTS" }),
    );
  });

  it("rejects duplicate member ids", () => {
    expect(() =>
      splitLargestRemainder(100n, [
        { memberId: "A", weight: 1n },
        { memberId: "A", weight: 2n },
      ]),
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_MEMBER" }));
  });

  it("rejects negative weights", () => {
    expect(() => splitLargestRemainder(100n, [{ memberId: "A", weight: -1n }])).toThrowError(
      expect.objectContaining({ code: "INVALID_WEIGHTS" }),
    );
  });

  it("rejects all-zero weights (W must be > 0)", () => {
    expect(() =>
      splitLargestRemainder(100n, [
        { memberId: "A", weight: 0n },
        { memberId: "B", weight: 0n },
      ]),
    ).toThrowError(expect.objectContaining({ code: "INVALID_WEIGHTS" }));
  });

  it("throws FinanceError instances with stable codes", () => {
    try {
      splitLargestRemainder(100n, []);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(FinanceError);
    }
  });
});
