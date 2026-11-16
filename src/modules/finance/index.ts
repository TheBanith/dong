/**
 * Finance module — the ONLY place money is calculated (constitution P1).
 * Pure functions on bigint Toman; no I/O. See docs/financial-rules.md.
 */
export { FinanceError, type FinanceErrorCode } from "./errors";
export { splitLargestRemainder, type MemberShare, type WeightedMember } from "./split";
export { computeBalances, type MemberBalance, type MemberTotals } from "./balances";
export { suggestSettlements, type SettlementSuggestion } from "./simplify";
export {
  computeSimpleSplit,
  DEFAULT_MAX_EXPENSE_TOTAL,
  type SimpleSplitInput,
  type SimpleSplitMethod,
  type SimpleSplitParticipant,
  type Toman,
} from "./simple";
export {
  computeItemized,
  type AdjustmentMode,
  type AdjustmentSplitType,
  type AdjustmentType,
  type ItemizedAdjustmentBreakdown,
  type ItemizedAdjustmentInput,
  type ItemizedAssignmentInput,
  type ItemizedInput,
  type ItemizedItemBreakdown,
  type ItemizedItemInput,
  type ItemizedResult,
} from "./itemized";
