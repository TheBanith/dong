import { describe, expect, it } from "vitest";

import { computeSimpleSplit, DEFAULT_MAX_EXPENSE_TOTAL, type MemberShare } from "@/modules/finance";

/**
 * Golden tests for computeSimpleSplit — docs/financial-rules.md §3 (simple
 * split methods) and §1/§10 (cap and validity). Written before the
 * implementation (TDD, constitution working rule 2).
 *
 * NOTE on PERCENT: financial-rules §1/§3 define member percents as integers
 * 0–100 summing to exactly 100 (permille ‰ is only for itemized
 * adjustments). These tests follow the normative document.
 */

function shares(result: MemberShare[]): Record<string, bigint> {
  return Object.fromEntries(result.map((r) => [r.memberId, r.share]));
}

describe("computeSimpleSplit — EQUAL", () => {
  it("splits 100,000 among three participants; extra Toman to smallest member_id", () => {
    const result = computeSimpleSplit({
      total: 100000n,
      method: "EQUAL",
      participants: [{ memberId: "C" }, { memberId: "A" }, { memberId: "B" }],
    });
    expect(shares(result)).toEqual({ A: 33334n, B: 33333n, C: 33333n });
  });

  it("allows a participant subset (not the whole group)", () => {
    const result = computeSimpleSplit({
      total: 1000n,
      method: "EQUAL",
      participants: [{ memberId: "B" }, { memberId: "D" }],
    });
    expect(shares(result)).toEqual({ B: 500n, D: 500n });
  });

  it("a single participant takes the whole total", () => {
    const result = computeSimpleSplit({
      total: 777n,
      method: "EQUAL",
      participants: [{ memberId: "A" }],
    });
    expect(shares(result)).toEqual({ A: 777n });
  });
});

describe("computeSimpleSplit — SHARES", () => {
  it("splits proportionally to integer weights", () => {
    const result = computeSimpleSplit({
      total: 1000n,
      method: "SHARES",
      participants: [
        { memberId: "A", weight: 1n },
        { memberId: "B", weight: 3n },
      ],
    });
    expect(shares(result)).toEqual({ A: 250n, B: 750n });
  });

  it("a zero weight yields a zero share", () => {
    const result = computeSimpleSplit({
      total: 100n,
      method: "SHARES",
      participants: [
        { memberId: "A", weight: 0n },
        { memberId: "B", weight: 2n },
      ],
    });
    expect(shares(result)).toEqual({ A: 0n, B: 100n });
  });

  it("rejects a missing weight", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "SHARES",
        participants: [{ memberId: "A" }],
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_WEIGHTS" }));
  });

  it("rejects a negative weight", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "SHARES",
        participants: [{ memberId: "A", weight: -2n }],
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_WEIGHTS" }));
  });

  it("rejects all-zero weights", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "SHARES",
        participants: [
          { memberId: "A", weight: 0n },
          { memberId: "B", weight: 0n },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_WEIGHTS" }));
  });
});

describe("computeSimpleSplit — PERCENT", () => {
  it("splits by integer percents summing to 100", () => {
    const result = computeSimpleSplit({
      total: 10000n,
      method: "PERCENT",
      participants: [
        { memberId: "A", percent: 50 },
        { memberId: "B", percent: 30 },
        { memberId: "C", percent: 20 },
      ],
    });
    expect(shares(result)).toEqual({ A: 5000n, B: 3000n, C: 2000n });
  });

  it("uses Largest Remainder for percents (33/33/34 over 100,001)", () => {
    // bases: 33000/33000/34000, remainders 33/33/34 → extra Toman to C.
    const result = computeSimpleSplit({
      total: 100001n,
      method: "PERCENT",
      participants: [
        { memberId: "A", percent: 33 },
        { memberId: "B", percent: 33 },
        { memberId: "C", percent: 34 },
      ],
    });
    expect(shares(result)).toEqual({ A: 33000n, B: 33000n, C: 34001n });
  });

  it("a 0% participant gets 0 and a 100% participant gets everything", () => {
    const result = computeSimpleSplit({
      total: 500n,
      method: "PERCENT",
      participants: [
        { memberId: "A", percent: 0 },
        { memberId: "B", percent: 100 },
      ],
    });
    expect(shares(result)).toEqual({ A: 0n, B: 500n });
  });

  it("rejects percents summing to 99", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "PERCENT",
        participants: [
          { memberId: "A", percent: 50 },
          { memberId: "B", percent: 49 },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "PERCENT_SUM_INVALID" }));
  });

  it("rejects percents summing to 101", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "PERCENT",
        participants: [
          { memberId: "A", percent: 51 },
          { memberId: "B", percent: 50 },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "PERCENT_SUM_INVALID" }));
  });

  it("rejects a non-integer percent", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "PERCENT",
        participants: [
          { memberId: "A", percent: 33.5 },
          { memberId: "B", percent: 66.5 },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "PERCENT_SUM_INVALID" }));
  });

  it("rejects an out-of-range percent even if the sum is 100", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "PERCENT",
        participants: [
          { memberId: "A", percent: 150 },
          { memberId: "B", percent: -50 },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "PERCENT_SUM_INVALID" }));
  });

  it("rejects a missing percent", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "PERCENT",
        participants: [{ memberId: "A" }, { memberId: "B", percent: 100 }],
      }),
    ).toThrowError(expect.objectContaining({ code: "PERCENT_SUM_INVALID" }));
  });
});

describe("computeSimpleSplit — EXACT", () => {
  it("accepts exact amounts summing to the total (no computation)", () => {
    const result = computeSimpleSplit({
      total: 1000n,
      method: "EXACT",
      participants: [
        { memberId: "B", amount: 600n },
        { memberId: "A", amount: 400n },
      ],
    });
    expect(shares(result)).toEqual({ A: 400n, B: 600n });
  });

  it("allows a zero exact amount", () => {
    const result = computeSimpleSplit({
      total: 100n,
      method: "EXACT",
      participants: [
        { memberId: "A", amount: 0n },
        { memberId: "B", amount: 100n },
      ],
    });
    expect(shares(result)).toEqual({ A: 0n, B: 100n });
  });

  it("rejects amounts that do not sum to the total", () => {
    expect(() =>
      computeSimpleSplit({
        total: 1000n,
        method: "EXACT",
        participants: [
          { memberId: "A", amount: 400n },
          { memberId: "B", amount: 500n },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "SUM_MISMATCH" }));
  });

  it("rejects a negative exact amount", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "EXACT",
        participants: [
          { memberId: "A", amount: -50n },
          { memberId: "B", amount: 150n },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_AMOUNT" }));
  });

  it("rejects a missing exact amount", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "EXACT",
        participants: [{ memberId: "A" }, { memberId: "B", amount: 100n }],
      }),
    ).toThrowError(expect.objectContaining({ code: "INVALID_AMOUNT" }));
  });
});

describe("computeSimpleSplit — total cap and structural validation", () => {
  it("accepts a total exactly at MAX_EXPENSE_TOTAL", () => {
    const result = computeSimpleSplit({
      total: DEFAULT_MAX_EXPENSE_TOTAL,
      method: "EQUAL",
      participants: [{ memberId: "A" }],
    });
    expect(shares(result)).toEqual({ A: DEFAULT_MAX_EXPENSE_TOTAL });
  });

  it("rejects one Toman above the cap with AMOUNT_NOT_ALLOWED", () => {
    expect(() =>
      computeSimpleSplit({
        total: DEFAULT_MAX_EXPENSE_TOTAL + 1n,
        method: "EQUAL",
        participants: [{ memberId: "A" }],
      }),
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_NOT_ALLOWED" }));
  });

  it("honours a caller-provided cap", () => {
    expect(() =>
      computeSimpleSplit({
        total: 101n,
        method: "EQUAL",
        participants: [{ memberId: "A" }],
        maxTotal: 100n,
      }),
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_NOT_ALLOWED" }));
  });

  it("rejects a zero total", () => {
    expect(() =>
      computeSimpleSplit({ total: 0n, method: "EQUAL", participants: [{ memberId: "A" }] }),
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_NOT_ALLOWED" }));
  });

  it("rejects a negative total", () => {
    expect(() =>
      computeSimpleSplit({ total: -5n, method: "EQUAL", participants: [{ memberId: "A" }] }),
    ).toThrowError(expect.objectContaining({ code: "AMOUNT_NOT_ALLOWED" }));
  });

  it("rejects an empty participant list", () => {
    expect(() =>
      computeSimpleSplit({ total: 100n, method: "EQUAL", participants: [] }),
    ).toThrowError(expect.objectContaining({ code: "EMPTY_PARTICIPANTS" }));
  });

  it("rejects duplicate participants", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "EQUAL",
        participants: [{ memberId: "A" }, { memberId: "A" }],
      }),
    ).toThrowError(expect.objectContaining({ code: "DUPLICATE_MEMBER" }));
  });

  it("rejects ITEMIZED (Phase 7) with a clear error", () => {
    expect(() =>
      computeSimpleSplit({
        total: 100n,
        method: "ITEMIZED",
        participants: [{ memberId: "A" }],
      }),
    ).toThrowError(expect.objectContaining({ code: "ITEMIZED_NOT_IMPLEMENTED" }));
  });
});
