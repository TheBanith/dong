import { describe, expect, it } from "vitest";

import {
  computeItemized,
  FinanceError,
  type ItemizedAdjustmentInput,
  type ItemizedInput,
} from "@/modules/finance";

/**
 * Unit tests for computeItemized — docs/financial-rules.md §4 and
 * docs/test-plan.md §2. The §4.3 worked example is the golden test: every
 * intermediate number in the document is asserted, not just the finals.
 * Members are "A" < "B" < "C" as in the document.
 */

function expectFinanceError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(FinanceError);
    expect((err as FinanceError).code).toBe(code);
    return;
  }
  throw new Error(`expected FinanceError ${code}, but nothing was thrown`);
}

function sharesOf(input: ItemizedInput): Map<string, bigint> {
  return new Map(computeItemized(input).shares.map((s) => [s.memberId, s.share]));
}

const GOLDEN: ItemizedInput = {
  items: [
    {
      name: "پیتزا",
      lineTotal: 300_000n,
      assignments: [
        { memberId: "A", weight: 1n },
        { memberId: "B", weight: 1n },
        { memberId: "C", weight: 1n },
      ],
    },
    { name: "سالاد", lineTotal: 150_000n, assignments: [{ memberId: "A", weight: 1n }] },
    {
      name: "نوشیدنی",
      lineTotal: 90_000n,
      assignments: [
        { memberId: "B", weight: 1n },
        { memberId: "C", weight: 1n },
      ],
    },
  ],
  adjustments: [
    { type: "DISCOUNT", mode: "PERCENT", valuePermille: 100n, splitType: "PROPORTIONAL" },
    { type: "SERVICE", mode: "PERCENT", valuePermille: 50n, splitType: "PROPORTIONAL" },
    { type: "TAX", mode: "PERCENT", valuePermille: 90n, splitType: "PROPORTIONAL" },
    { type: "TIP", mode: "FIXED", valueAmount: 20_000n, splitType: "EQUAL" },
  ],
};

describe("computeItemized — §4.3 golden example", () => {
  it("reproduces every number of the worked example", () => {
    const result = computeItemized(GOLDEN);

    expect(result.participants).toEqual(["A", "B", "C"]);
    expect(result.subtotal).toBe(540_000n);
    expect(result.net).toBe(486_000n);
    expect(result.total).toBe(574_040n);

    // Per-item shares: pizza split 3 ways; salad all A; drink B+C.
    expect(result.items[0].shares).toEqual([
      { memberId: "A", share: 100_000n },
      { memberId: "B", share: 100_000n },
      { memberId: "C", share: 100_000n },
    ]);
    expect(result.items[1].shares).toEqual([{ memberId: "A", share: 150_000n }]);
    expect(result.items[2].shares).toEqual([
      { memberId: "B", share: 45_000n },
      { memberId: "C", share: 45_000n },
    ]);
    expect(result.itemShares).toEqual([
      { memberId: "A", share: 250_000n },
      { memberId: "B", share: 145_000n },
      { memberId: "C", share: 145_000n },
    ]);

    // Adjustments come back in pipeline order with the document's amounts.
    expect(result.adjustments.map((a) => a.type)).toEqual(["DISCOUNT", "SERVICE", "TAX", "TIP"]);
    const [discount, service, tax, tip] = result.adjustments;
    expect(discount.computedAmount).toBe(54_000n);
    expect(discount.deltas).toEqual([
      { memberId: "A", share: -25_000n },
      { memberId: "B", share: -14_500n },
      { memberId: "C", share: -14_500n },
    ]);
    expect(result.netShares).toEqual([
      { memberId: "A", share: 225_000n },
      { memberId: "B", share: 130_500n },
      { memberId: "C", share: 130_500n },
    ]);
    expect(service.computedAmount).toBe(24_300n);
    expect(service.deltas).toEqual([
      { memberId: "A", share: 11_250n },
      { memberId: "B", share: 6_525n },
      { memberId: "C", share: 6_525n },
    ]);
    expect(tax.computedAmount).toBe(43_740n);
    expect(tax.deltas).toEqual([
      { memberId: "A", share: 20_250n },
      { memberId: "B", share: 11_745n },
      { memberId: "C", share: 11_745n },
    ]);
    expect(tip.computedAmount).toBe(20_000n);
    expect(tip.deltas).toEqual([
      { memberId: "A", share: 6_667n },
      { memberId: "B", share: 6_667n },
      { memberId: "C", share: 6_666n },
    ]);

    expect(result.shares).toEqual([
      { memberId: "A", share: 263_167n },
      { memberId: "B", share: 155_437n },
      { memberId: "C", share: 155_436n },
    ]);
  });

  it("is independent of the input order of adjustments", () => {
    const reversed: ItemizedInput = {
      ...GOLDEN,
      adjustments: [...(GOLDEN.adjustments as ItemizedAdjustmentInput[])].reverse(),
    };
    expect(computeItemized(reversed)).toEqual(computeItemized(GOLDEN));
  });
});

describe("computeItemized — pipeline behaviour", () => {
  it("without adjustments the finals are the item shares", () => {
    const result = computeItemized({
      items: [
        {
          name: "x",
          lineTotal: 1_000n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 1n },
          ],
        },
      ],
    });
    expect(result.adjustments).toEqual([]);
    expect(result.subtotal).toBe(1_000n);
    expect(result.net).toBe(1_000n);
    expect(result.total).toBe(1_000n);
    expect(result.shares).toEqual([
      { memberId: "A", share: 500n },
      { memberId: "B", share: 500n },
    ]);
  });

  it("keeps a participant whose item share rounds to zero", () => {
    const result = computeItemized({
      items: [
        {
          name: "x",
          lineTotal: 3n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 100n },
          ],
        },
      ],
    });
    expect(result.shares).toEqual([
      { memberId: "A", share: 0n },
      { memberId: "B", share: 3n },
    ]);
  });

  it("percent discount only, proportional to item shares", () => {
    const result = computeItemized({
      items: [{ name: "x", lineTotal: 10_000n, assignments: [{ memberId: "A", weight: 1n }] }],
      adjustments: [
        { type: "DISCOUNT", mode: "PERCENT", valuePermille: 100n, splitType: "PROPORTIONAL" },
      ],
    });
    expect(result.adjustments[0].computedAmount).toBe(1_000n);
    expect(result.net).toBe(9_000n);
    expect(result.total).toBe(9_000n);
    expect(result.shares).toEqual([{ memberId: "A", share: 9_000n }]);
  });

  it("fixed discount split equally", () => {
    const result = computeItemized({
      items: [
        {
          name: "x",
          lineTotal: 3_000n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 1n },
            { memberId: "C", weight: 1n },
          ],
        },
      ],
      adjustments: [
        { type: "DISCOUNT", mode: "FIXED", valueAmount: 300n, splitType: "EQUAL" },
      ],
    });
    expect(result.adjustments[0].deltas).toEqual([
      { memberId: "A", share: -100n },
      { memberId: "B", share: -100n },
      { memberId: "C", share: -100n },
    ]);
    expect(result.total).toBe(2_700n);
    expect(sharesOf({
      items: [
        {
          name: "x",
          lineTotal: 3_000n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 1n },
            { memberId: "C", weight: 1n },
          ],
        },
      ],
      adjustments: [
        { type: "DISCOUNT", mode: "FIXED", valueAmount: 300n, splitType: "EQUAL" },
      ],
    }).get("A")).toBe(900n);
  });

  it("fixed service split equally", () => {
    const result = computeItemized({
      items: [
        {
          name: "x",
          lineTotal: 1_000n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 1n },
          ],
        },
      ],
      adjustments: [{ type: "SERVICE", mode: "FIXED", valueAmount: 100n, splitType: "EQUAL" }],
    });
    expect(result.adjustments[0].deltas).toEqual([
      { memberId: "A", share: 50n },
      { memberId: "B", share: 50n },
    ]);
    expect(result.total).toBe(1_100n);
  });

  it("100% discount + fixed service falls back to EQUAL distribution (§4.2)", () => {
    const result = computeItemized({
      items: [
        {
          name: "x",
          lineTotal: 3_000n,
          assignments: [
            { memberId: "A", weight: 1n },
            { memberId: "B", weight: 1n },
            { memberId: "C", weight: 1n },
          ],
        },
      ],
      adjustments: [
        { type: "DISCOUNT", mode: "PERCENT", valuePermille: 1000n, splitType: "PROPORTIONAL" },
        { type: "SERVICE", mode: "FIXED", valueAmount: 900n, splitType: "PROPORTIONAL" },
        { type: "TAX", mode: "PERCENT", valuePermille: 100n, splitType: "PROPORTIONAL" },
      ],
    });
    expect(result.net).toBe(0n);
    // Percent tax on a zero net is zero; the fixed service cannot be
    // distributed proportionally (all net shares are 0) → EQUAL fallback.
    expect(result.adjustments[1].computedAmount).toBe(900n);
    expect(result.adjustments[1].deltas).toEqual([
      { memberId: "A", share: 300n },
      { memberId: "B", share: 300n },
      { memberId: "C", share: 300n },
    ]);
    expect(result.adjustments[2].computedAmount).toBe(0n);
    expect(result.adjustments[2].deltas).toEqual([
      { memberId: "A", share: 0n },
      { memberId: "B", share: 0n },
      { memberId: "C", share: 0n },
    ]);
    expect(result.total).toBe(900n);
    expect(result.shares).toEqual([
      { memberId: "A", share: 300n },
      { memberId: "B", share: 300n },
      { memberId: "C", share: 300n },
    ]);
  });

  it("supports one-decimal percents via permille (9.5% = 95‰)", () => {
    const result = computeItemized({
      items: [{ name: "x", lineTotal: 100_000n, assignments: [{ memberId: "A", weight: 1n }] }],
      adjustments: [
        { type: "TAX", mode: "PERCENT", valuePermille: 95n, splitType: "PROPORTIONAL" },
      ],
    });
    expect(result.adjustments[0].computedAmount).toBe(9_500n);
    expect(result.total).toBe(109_500n);
  });

  it("rounds percent amounts half-up: exactly .5 goes up, below .5 goes down", () => {
    const up = computeItemized({
      items: [{ name: "x", lineTotal: 100n, assignments: [{ memberId: "A", weight: 1n }] }],
      adjustments: [
        { type: "SERVICE", mode: "PERCENT", valuePermille: 5n, splitType: "PROPORTIONAL" },
      ],
    });
    // 100 × 5‰ = 0.5 → round_half_up → 1.
    expect(up.adjustments[0].computedAmount).toBe(1n);
    expect(up.total).toBe(101n);

    const down = computeItemized({
      items: [{ name: "x", lineTotal: 100n, assignments: [{ memberId: "A", weight: 1n }] }],
      adjustments: [
        { type: "SERVICE", mode: "PERCENT", valuePermille: 4n, splitType: "PROPORTIONAL" },
      ],
    });
    // 100 × 4‰ = 0.4 → 0.
    expect(down.adjustments[0].computedAmount).toBe(0n);
    expect(down.total).toBe(100n);
  });

  it("a zero-valued adjustment distributes zero deltas", () => {
    const result = computeItemized({
      items: [{ name: "x", lineTotal: 1_000n, assignments: [{ memberId: "A", weight: 1n }] }],
      adjustments: [{ type: "TIP", mode: "FIXED", valueAmount: 0n, splitType: "EQUAL" }],
    });
    expect(result.adjustments[0].computedAmount).toBe(0n);
    expect(result.adjustments[0].deltas).toEqual([{ memberId: "A", share: 0n }]);
    expect(result.total).toBe(1_000n);
  });

  it("accepts a total exactly at a custom cap and rejects one Toman above", () => {
    const base: ItemizedInput = {
      items: [{ name: "x", lineTotal: 1_000n, assignments: [{ memberId: "A", weight: 1n }] }],
    };
    expect(computeItemized({ ...base, maxTotal: 1_000n }).total).toBe(1_000n);
    expectFinanceError(() => computeItemized({ ...base, maxTotal: 999n }), "AMOUNT_NOT_ALLOWED");
  });
});

describe("computeItemized — validation errors", () => {
  const oneItem = {
    name: "x",
    lineTotal: 1_000n,
    assignments: [{ memberId: "A", weight: 1n }],
  };

  it("rejects an empty item list", () => {
    expectFinanceError(() => computeItemized({ items: [] }), "EMPTY_ITEMS");
  });

  it("rejects non-positive line totals", () => {
    expectFinanceError(
      () => computeItemized({ items: [{ ...oneItem, lineTotal: 0n }] }),
      "INVALID_AMOUNT",
    );
    expectFinanceError(
      () => computeItemized({ items: [{ ...oneItem, lineTotal: -5n }] }),
      "INVALID_AMOUNT",
    );
  });

  it("rejects an item without assignments", () => {
    expectFinanceError(
      () => computeItemized({ items: [{ name: "x", lineTotal: 100n, assignments: [] }] }),
      "EMPTY_PARTICIPANTS",
    );
  });

  it("rejects non-positive assignment weights", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [{ name: "x", lineTotal: 100n, assignments: [{ memberId: "A", weight: 0n }] }],
        }),
      "INVALID_WEIGHTS",
    );
    expectFinanceError(
      () =>
        computeItemized({
          items: [{ name: "x", lineTotal: 100n, assignments: [{ memberId: "A", weight: -1n }] }],
        }),
      "INVALID_WEIGHTS",
    );
  });

  it("rejects a duplicated member inside one item's assignments", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [
            {
              name: "x",
              lineTotal: 100n,
              assignments: [
                { memberId: "A", weight: 1n },
                { memberId: "A", weight: 2n },
              ],
            },
          ],
        }),
      "DUPLICATE_MEMBER",
    );
  });

  it("rejects two adjustments of the same type", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [oneItem],
          adjustments: [
            { type: "DISCOUNT", mode: "PERCENT", valuePermille: 100n, splitType: "EQUAL" },
            { type: "DISCOUNT", mode: "FIXED", valueAmount: 10n, splitType: "EQUAL" },
          ],
        }),
      "DUPLICATE_ADJUSTMENT",
    );
  });

  it("rejects malformed adjustment values", () => {
    const bad: ItemizedAdjustmentInput[] = [
      { type: "TAX", mode: "PERCENT", splitType: "EQUAL" }, // permille missing
      { type: "TAX", mode: "PERCENT", valuePermille: -1n, splitType: "EQUAL" },
      { type: "TAX", mode: "PERCENT", valuePermille: 1001n, splitType: "EQUAL" },
      { type: "TIP", mode: "FIXED", splitType: "EQUAL" }, // amount missing
      { type: "TIP", mode: "FIXED", valueAmount: -1n, splitType: "EQUAL" },
    ];
    for (const adjustment of bad) {
      expectFinanceError(
        () => computeItemized({ items: [oneItem], adjustments: [adjustment] }),
        "INVALID_ADJUSTMENT",
      );
    }
  });

  it("rejects a fixed discount larger than the subtotal", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [oneItem],
          adjustments: [
            { type: "DISCOUNT", mode: "FIXED", valueAmount: 1_001n, splitType: "EQUAL" },
          ],
        }),
      "DISCOUNT_EXCEEDS_SUBTOTAL",
    );
  });

  it("rejects a zero total (100% discount and nothing else)", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [oneItem],
          adjustments: [
            { type: "DISCOUNT", mode: "PERCENT", valuePermille: 1000n, splitType: "EQUAL" },
          ],
        }),
      "AMOUNT_NOT_ALLOWED",
    );
  });

  it("rejects a total above the default cap", () => {
    expectFinanceError(
      () =>
        computeItemized({
          items: [{ name: "x", lineTotal: 100_000_001n, assignments: [{ memberId: "A", weight: 1n }] }],
        }),
      "AMOUNT_NOT_ALLOWED",
    );
  });

  it("rejects an EQUAL discount that would drive a net share negative", () => {
    // A's item share is 0 (tiny weight), B's is 3; an equal discount of 2
    // takes 1 from each → A's net share would be −1.
    expectFinanceError(
      () =>
        computeItemized({
          items: [
            {
              name: "x",
              lineTotal: 3n,
              assignments: [
                { memberId: "A", weight: 1n },
                { memberId: "B", weight: 100n },
              ],
            },
          ],
          adjustments: [
            { type: "DISCOUNT", mode: "FIXED", valueAmount: 2n, splitType: "EQUAL" },
          ],
        }),
      "NEGATIVE_NET_SHARE",
    );
  });
});
