import { FinanceError } from "./errors";
import { DEFAULT_MAX_EXPENSE_TOTAL, type Toman } from "./simple";
import { splitLargestRemainder, type MemberShare } from "./split";

/**
 * Itemized expense computation — docs/financial-rules.md §4.
 *
 * Pure function, BigInt only (constitution P1/P2). The pipeline (§4.2):
 *   1. Each item's line_total is split by Largest Remainder over its
 *      assignment weights → item_share[m] (Σ over items).
 *   2. subtotal = Σ line_total (= Σ item_share by LR's guarantee).
 *   3. DISCOUNT: PERCENT → round_half_up(subtotal × ‰ / 1000); FIXED →
 *      the amount; D ≤ subtotal is required. It is distributed by its
 *      split_type — PROPORTIONAL weights are the item shares (the §4.3
 *      numbers pin this base), EQUAL weights are 1 per participant.
 *      net = subtotal − D; net_share[m] = item_share[m] − discount[m].
 *   4. SERVICE / TAX / TIP amounts are computed on `net` — PERCENT →
 *      round_half_up(net × ‰ / 1000), FIXED → the amount — and never
 *      compound (clarify C5).
 *   5. total = net + service + tax + tip; 0 < total ≤ MAX_EXPENSE_TOTAL.
 *   6. Each of SERVICE/TAX/TIP is distributed by LR: PROPORTIONAL
 *      weights = net_share[m] (C5), EQUAL weights = 1 per participant.
 *      Fallback (§4.2): when Σ net_share = 0 and a positive amount must
 *      be distributed, PROPORTIONAL degrades to EQUAL.
 *   7. share[m] = net_share[m] + service[m] + tax[m] + tip[m], so
 *      Σ share = total exactly (every LR distributes its amount fully).
 *
 * Adjustments apply in the FIXED type order DISCOUNT → SERVICE → TAX →
 * TIP regardless of input order, and the breakdown is returned in that
 * order. A "participant" is a member with at least one item assignment.
 *
 * Negative net shares: an EQUAL discount can assign a participant more
 * discount than their item share. The rules do not define negative
 * shares (and expense_splits enforces share_amount ≥ 0), so that input
 * is rejected with NEGATIVE_NET_SHARE rather than silently clamped.
 * PROPORTIONAL discounts can never cause it (D ≤ subtotal implies
 * discount_share[m] ≤ item_share[m]).
 */

export type AdjustmentType = "DISCOUNT" | "SERVICE" | "TAX" | "TIP";
export type AdjustmentMode = "PERCENT" | "FIXED";
export type AdjustmentSplitType = "PROPORTIONAL" | "EQUAL";

const PIPELINE_ORDER: AdjustmentType[] = ["DISCOUNT", "SERVICE", "TAX", "TIP"];

export interface ItemizedAssignmentInput {
  memberId: string;
  /** Integer weight > 0 (financial-rules §4.1). */
  weight: bigint;
}

export interface ItemizedItemInput {
  name: string;
  /** Line total in Toman, > 0. Quantity is informational only and is
   *  NOT part of the computation (§4.1), so it is not an input here. */
  lineTotal: bigint;
  assignments: ItemizedAssignmentInput[];
}

export interface ItemizedAdjustmentInput {
  type: AdjustmentType;
  mode: AdjustmentMode;
  /** PERCENT only: permille 0..1000 (9.5% = 95). */
  valuePermille?: bigint;
  /** FIXED only: Toman amount ≥ 0. */
  valueAmount?: bigint;
  splitType: AdjustmentSplitType;
}

export interface ItemizedInput {
  items: ItemizedItemInput[];
  adjustments?: ItemizedAdjustmentInput[];
  /** Overrides DEFAULT_MAX_EXPENSE_TOTAL (config, EXP-8 pattern). */
  maxTotal?: Toman;
}

export interface ItemizedItemBreakdown {
  name: string;
  lineTotal: bigint;
  shares: MemberShare[];
}

export interface ItemizedAdjustmentBreakdown {
  type: AdjustmentType;
  mode: AdjustmentMode;
  valuePermille: bigint | null;
  valueAmount: bigint | null;
  splitType: AdjustmentSplitType;
  /** The computed Toman amount of this adjustment (magnitude ≥ 0; the
   *  sign is implied by the type — DISCOUNT subtracts, the rest add). */
  computedAmount: bigint;
  /** Per-participant signed deltas: negative for DISCOUNT. */
  deltas: MemberShare[];
}

export interface ItemizedResult {
  /** Final per-member shares (participants only), member_id ascending. */
  shares: MemberShare[];
  total: bigint;
  subtotal: bigint;
  net: bigint;
  /** Union of item assignees, member_id ascending. */
  participants: string[];
  itemShares: MemberShare[];
  netShares: MemberShare[];
  items: ItemizedItemBreakdown[];
  adjustments: ItemizedAdjustmentBreakdown[];
}

/** A validated adjustment with its operative value resolved. */
interface NormalizedAdjustment {
  type: AdjustmentType;
  mode: AdjustmentMode;
  splitType: AdjustmentSplitType;
  valuePermille: bigint | null;
  valueAmount: bigint | null;
  /** Permille for PERCENT, Toman for FIXED. */
  value: bigint;
}

/** round_half_up(base × permille / 1000) — §4.2: (x·pm + 500) div 1000.
 *  Inputs are non-negative here, so half-up is half-away-from-zero. */
function percentOf(base: bigint, permille: bigint): bigint {
  return (base * permille + 500n) / 1000n;
}

function addTo(map: Map<string, bigint>, memberId: string, delta: bigint): void {
  map.set(memberId, (map.get(memberId) ?? 0n) + delta);
}

function toSortedShares(map: Map<string, bigint>): MemberShare[] {
  return [...map.entries()]
    .map(([memberId, share]) => ({ memberId, share }))
    .sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
}

function normalizeAdjustments(input: ItemizedAdjustmentInput[]): Map<AdjustmentType, NormalizedAdjustment> {
  const byType = new Map<AdjustmentType, NormalizedAdjustment>();
  for (const adj of input) {
    if (byType.has(adj.type)) {
      throw new FinanceError("DUPLICATE_ADJUSTMENT", `duplicate adjustment type: ${adj.type}`);
    }
    if (adj.mode === "PERCENT") {
      if (adj.valuePermille === undefined || adj.valuePermille < 0n || adj.valuePermille > 1000n) {
        throw new FinanceError(
          "INVALID_ADJUSTMENT",
          "a PERCENT adjustment needs a permille value between 0 and 1000",
        );
      }
      byType.set(adj.type, {
        type: adj.type,
        mode: adj.mode,
        splitType: adj.splitType,
        valuePermille: adj.valuePermille,
        valueAmount: null,
        value: adj.valuePermille,
      });
    } else {
      if (adj.valueAmount === undefined || adj.valueAmount < 0n) {
        throw new FinanceError(
          "INVALID_ADJUSTMENT",
          "a FIXED adjustment needs a non-negative Toman amount",
        );
      }
      byType.set(adj.type, {
        type: adj.type,
        mode: adj.mode,
        splitType: adj.splitType,
        valuePermille: null,
        valueAmount: adj.valueAmount,
        value: adj.valueAmount,
      });
    }
  }
  return byType;
}

export function computeItemized(input: ItemizedInput): ItemizedResult {
  const maxTotal = input.maxTotal ?? DEFAULT_MAX_EXPENSE_TOTAL;
  if (input.items.length === 0) {
    throw new FinanceError("EMPTY_ITEMS", "an itemized expense needs at least one item");
  }

  // §4.2 step 1–2: per-item LR, aggregated item shares, subtotal.
  const itemShareByMember = new Map<string, bigint>();
  const itemBreakdowns: ItemizedItemBreakdown[] = [];
  let subtotal = 0n;
  for (const item of input.items) {
    if (item.lineTotal <= 0n) {
      throw new FinanceError("INVALID_AMOUNT", "item line totals must be positive");
    }
    if (item.assignments.length === 0) {
      throw new FinanceError(
        "EMPTY_PARTICIPANTS",
        "every item needs at least one assignment",
      );
    }
    for (const assignment of item.assignments) {
      if (assignment.weight <= 0n) {
        throw new FinanceError(
          "INVALID_WEIGHTS",
          "assignment weights must be positive integers",
        );
      }
    }
    const shares = splitLargestRemainder(
      item.lineTotal,
      item.assignments.map((a) => ({ memberId: a.memberId, weight: a.weight })),
    );
    for (const share of shares) addTo(itemShareByMember, share.memberId, share.share);
    subtotal += item.lineTotal;
    itemBreakdowns.push({ name: item.name, lineTotal: item.lineTotal, shares });
  }
  const participants = [...itemShareByMember.keys()].sort();

  const byType = normalizeAdjustments(input.adjustments ?? []);

  /**
   * Distributes `amount` over the participants. PROPORTIONAL uses the
   * given weight map (whose keys are exactly the participants); when its
   * weights sum to zero it falls back to EQUAL (§4.2). A zero amount
   * distributes all-zero deltas without calling LR.
   */
  function distribute(
    amount: bigint,
    splitType: AdjustmentSplitType,
    proportionalWeights: Map<string, bigint>,
  ): Map<string, bigint> {
    const result = new Map<string, bigint>();
    for (const memberId of participants) result.set(memberId, 0n);
    if (amount === 0n) return result;
    let weights: { memberId: string; weight: bigint }[];
    if (splitType === "EQUAL") {
      weights = participants.map((memberId) => ({ memberId, weight: 1n }));
    } else {
      let totalWeight = 0n;
      for (const weight of proportionalWeights.values()) totalWeight += weight;
      weights =
        totalWeight > 0n
          ? [...proportionalWeights.entries()].map(([memberId, weight]) => ({ memberId, weight }))
          : participants.map((memberId) => ({ memberId, weight: 1n }));
    }
    for (const share of splitLargestRemainder(amount, weights)) {
      result.set(share.memberId, share.share);
    }
    return result;
  }

  function adjustmentAmount(adj: NormalizedAdjustment, percentBase: bigint): bigint {
    return adj.mode === "PERCENT" ? percentOf(percentBase, adj.value) : adj.value;
  }

  function breakdownOf(adj: NormalizedAdjustment, computedAmount: bigint, deltas: Map<string, bigint>): ItemizedAdjustmentBreakdown {
    return {
      type: adj.type,
      mode: adj.mode,
      valuePermille: adj.valuePermille,
      valueAmount: adj.valueAmount,
      splitType: adj.splitType,
      computedAmount,
      deltas: toSortedShares(deltas),
    };
  }

  // §4.2 step 3: discount → net shares.
  const breakdowns: ItemizedAdjustmentBreakdown[] = [];
  const netShareByMember = new Map(itemShareByMember);
  let discountAmount = 0n;
  const discount = byType.get("DISCOUNT");
  if (discount) {
    discountAmount = adjustmentAmount(discount, subtotal);
    if (discountAmount > subtotal) {
      throw new FinanceError(
        "DISCOUNT_EXCEEDS_SUBTOTAL",
        "the discount cannot exceed the items subtotal",
      );
    }
    const deltas = distribute(discountAmount, discount.splitType, itemShareByMember);
    const signed = new Map<string, bigint>();
    for (const [memberId, delta] of deltas) {
      netShareByMember.set(memberId, (netShareByMember.get(memberId) as bigint) - delta);
      signed.set(memberId, -delta);
    }
    for (const memberId of participants) {
      if ((netShareByMember.get(memberId) as bigint) < 0n) {
        throw new FinanceError(
          "NEGATIVE_NET_SHARE",
          "the discount would drive a member's net share below zero",
        );
      }
    }
    breakdowns.push(breakdownOf(discount, discountAmount, signed));
  }
  const net = subtotal - discountAmount;

  // §4.2 steps 4–7: service/tax/tip on net, distributed, accumulated.
  const finalShareByMember = new Map(netShareByMember);
  let adjustmentsTotal = 0n;
  for (const type of PIPELINE_ORDER.slice(1)) {
    const adj = byType.get(type);
    if (!adj) continue;
    const amount = adjustmentAmount(adj, net);
    adjustmentsTotal += amount;
    const deltas = distribute(amount, adj.splitType, netShareByMember);
    for (const [memberId, delta] of deltas) addTo(finalShareByMember, memberId, delta);
    breakdowns.push(breakdownOf(adj, amount, deltas));
  }

  const total = net + adjustmentsTotal;
  if (total <= 0n || total > maxTotal) {
    throw new FinanceError(
      "AMOUNT_NOT_ALLOWED",
      "the total must be positive and within the allowed maximum",
    );
  }

  return {
    shares: toSortedShares(finalShareByMember),
    total,
    subtotal,
    net,
    participants,
    itemShares: toSortedShares(itemShareByMember),
    netShares: toSortedShares(netShareByMember),
    items: itemBreakdowns,
    adjustments: breakdowns,
  };
}
