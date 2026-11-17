import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import type { ExpenseChangeType, SplitMethod } from "@/db/schema";
import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  computeItemized,
  computeSimpleSplit,
  DEFAULT_MAX_EXPENSE_TOTAL,
  FinanceError,
  type AdjustmentMode,
  type AdjustmentSplitType,
  type AdjustmentType,
  type ItemizedResult,
  type MemberShare,
} from "@/modules/finance";
import { writeAuditEvent } from "@/modules/groups/audit";
import {
  ADMIN_ROLES,
  requireRole,
  resolveMembership,
  type MemberRow,
} from "@/modules/groups/membership";
import { createNotificationsForEvent } from "@/modules/notifications/service";

import { beginIdempotent, completeIdempotent } from "./idempotency";
import { assertExpenseDateAllowed } from "./validation";

/**
 * Expense service (EXP-1..9, plan §3 layering). Every operation runs in the
 * caller's user transaction (RLS, ADR-007) after membership resolution
 * (Phase 2 contract). All split math is delegated to src/modules/finance —
 * the ONLY place money is calculated (constitution P1). Writes are
 * idempotent (ADR-008) and append a full-content row to expense_versions
 * (constitution P3).
 */

export interface ExpensePayerInput {
  memberId: string;
  amount: bigint;
}

export interface ExpenseParticipantInput {
  memberId: string;
  weight?: bigint;
  percent?: number;
  amount?: bigint;
}

export interface ExpenseItemAssignmentInput {
  memberId: string;
  weight: bigint;
}

export interface ExpenseItemInput {
  name: string;
  lineTotal: bigint;
  /** Informational only (§4.1) — never affects the computation. */
  quantity: number;
  assignments: ExpenseItemAssignmentInput[];
}

export interface ExpenseAdjustmentInput {
  type: AdjustmentType;
  mode: AdjustmentMode;
  valuePermille?: bigint;
  valueAmount?: bigint;
  splitType: AdjustmentSplitType;
}

export interface ExpenseInput {
  description: string;
  /** For simple methods: the authoritative total. For ITEMIZED: the
   *  client's optional expectation (0n = absent) — the server computes
   *  the authoritative total via computeItemized and a non-zero sent
   *  total must match it exactly. */
  totalAmount: bigint;
  /** YYYY-MM-DD (Gregorian storage; Jalali lives in the UI — ADR-010). */
  expenseDate: string;
  categoryId: string | null;
  note: string | null;
  splitMethod: SplitMethod;
  payers: ExpensePayerInput[];
  participants: ExpenseParticipantInput[];
  /** ITEMIZED only. */
  items?: ExpenseItemInput[];
  /** ITEMIZED only. */
  adjustments?: ExpenseAdjustmentInput[];
}

export interface PublicPayer {
  member_id: string;
  amount: number;
}

export interface PublicSplit {
  member_id: string;
  share_amount: number;
}

export interface PublicItemAssignment {
  member_id: string;
  weight: number;
}

export interface PublicExpenseItem {
  name: string;
  line_total: number;
  quantity: number;
  assignments: PublicItemAssignment[];
  /** This item's per-member shares, recomputed by the finance module. */
  shares: PublicSplit[];
}

export interface PublicExpenseAdjustment {
  type: string;
  mode: string;
  value_permille: number | null;
  value: number | null;
  split_type: string;
  computed_amount: number;
}

/** The §4.3-style breakdown attached to ITEMIZED detail/preview responses. */
export interface PublicItemizedBreakdown {
  subtotal: number;
  net: number;
  items: PublicExpenseItem[];
  adjustments: (PublicExpenseAdjustment & { deltas: PublicSplit[] })[];
}

export interface PublicExpense {
  id: string;
  group_id: string;
  created_by_member_id: string;
  description: string;
  total_amount: number;
  split_method: string;
  expense_date: string;
  category_id: string | null;
  note: string | null;
  current_version: number;
  status: string;
  created_at: string;
  updated_at: string;
  payers: PublicPayer[];
  splits: PublicSplit[];
  /** ITEMIZED detail only: the stored items with per-item shares. */
  items?: PublicExpenseItem[];
  /** ITEMIZED detail only: the stored adjustments with computed amounts. */
  adjustments?: PublicExpenseAdjustment[];
}

export interface PublicExpenseVersion {
  version_number: number;
  change_type: string;
  edited_by_member_id: string;
  created_at: string;
  snapshot: ExpenseSnapshot;
}

/** Full expense content as stored in expense_versions (amounts as strings). */
export interface ExpenseSnapshot {
  description: string;
  total_amount: string;
  split_method: string;
  expense_date: string;
  category_id: string | null;
  note: string | null;
  payers: { member_id: string; amount: string }[];
  splits: { member_id: string; share_amount: string }[];
  /** ITEMIZED only: the full item/adjustment content of this version. */
  items?: {
    name: string;
    line_total: string;
    quantity: number;
    assignments: { member_id: string; weight: string }[];
  }[];
  adjustments?: {
    type: string;
    mode: string;
    value_permille: number | null;
    value: string | null;
    split_type: string;
    computed_amount: string;
  }[];
}

interface ExpenseRow {
  id: string;
  group_id: string;
  created_by_member_id: string;
  description: string;
  total_amount: string;
  split_method: string;
  expense_date: string;
  category_id: string | null;
  note: string | null;
  current_version: number;
  status: string;
  created_at: Date;
  updated_at: Date;
}

const EXPENSE_COLUMNS = `id, group_id, created_by_member_id, description, total_amount::text AS total_amount,
  split_method, expense_date::text AS expense_date, category_id, note, current_version, status, created_at, updated_at`;

function expenseNotFound(): ApiError {
  return new ApiError("EXPENSE_NOT_FOUND", t("errors.expenseNotFound"), 404);
}

/** EXP-8: the cap is configuration (env MAX_EXPENSE_TOTAL), never shown in the UI. */
function maxExpenseTotal(): bigint {
  const raw = process.env.MAX_EXPENSE_TOTAL;
  if (raw && /^\d+$/.test(raw.trim())) return BigInt(raw.trim());
  return DEFAULT_MAX_EXPENSE_TOTAL;
}

/** Maps finance-module errors to the API error contract (financial-rules §11). */
function financeToApiError(err: FinanceError): ApiError {
  switch (err.code) {
    case "AMOUNT_NOT_ALLOWED":
      return new ApiError("AMOUNT_NOT_ALLOWED", t("errors.amountNotAllowed"), 422);
    case "PERCENT_SUM_INVALID":
      return new ApiError("PERCENT_SUM_INVALID", t("errors.percentSumInvalid"), 422);
    case "SUM_MISMATCH":
      return new ApiError("SUM_MISMATCH", t("errors.sumMismatch"), 422);
    case "ITEMIZED_NOT_IMPLEMENTED":
      return new ApiError("ITEMIZED_NOT_IMPLEMENTED", t("errors.itemizedNotSupported"), 422);
    case "INVALID_WEIGHTS":
      return new ApiError("INVALID_WEIGHTS", t("errors.validationFailed"), 422);
    case "INVALID_AMOUNT":
      return new ApiError("INVALID_AMOUNT", t("errors.validationFailed"), 422);
    case "DUPLICATE_ADJUSTMENT":
      return new ApiError("DUPLICATE_ADJUSTMENT", t("errors.duplicateAdjustment"), 422);
    case "INVALID_ADJUSTMENT":
      return new ApiError("INVALID_ADJUSTMENT", t("errors.invalidAdjustment"), 422);
    case "DISCOUNT_EXCEEDS_SUBTOTAL":
      return new ApiError("DISCOUNT_EXCEEDS_SUBTOTAL", t("errors.discountExceedsSubtotal"), 422);
    case "NEGATIVE_NET_SHARE":
      return new ApiError("NEGATIVE_NET_SHARE", t("errors.negativeNetShare"), 422);
    default:
      // EMPTY_PARTICIPANTS / DUPLICATE_MEMBER / EMPTY_ITEMS are
      // request-shape problems.
      return new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400);
  }
}

function computeSplits(input: ExpenseInput): MemberShare[] {
  try {
    return computeSimpleSplit({
      total: input.totalAmount,
      method: input.splitMethod,
      participants: input.participants.map((p) => ({
        memberId: p.memberId,
        weight: p.weight,
        percent: p.percent,
        amount: p.amount,
      })),
      maxTotal: maxExpenseTotal(),
    });
  } catch (err) {
    if (err instanceof FinanceError) throw financeToApiError(err);
    throw err;
  }
}

/** The outcome of the finance computation for one expense write. */
interface ComputedExpense {
  /** The authoritative total: the client's for simple methods, the
   *  finance module's computed total for ITEMIZED. */
  totalAmount: bigint;
  splits: MemberShare[];
  itemized: ItemizedResult | null;
}

/** CLARIFY C4: at most 100 item rows per expense. */
const MAX_ITEMS_PER_EXPENSE = 100;

function computeExpense(input: ExpenseInput): ComputedExpense {
  if (input.splitMethod !== "ITEMIZED") {
    return { totalAmount: input.totalAmount, splits: computeSplits(input), itemized: null };
  }
  if (!input.items || input.items.length === 0) {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      items: "items_required",
    });
  }
  if (input.items.length > MAX_ITEMS_PER_EXPENSE) {
    throw new ApiError("LIMIT_EXCEEDED", t("errors.limitExceeded"), 422);
  }
  let result: ItemizedResult;
  try {
    result = computeItemized({
      items: input.items,
      adjustments: input.adjustments,
      maxTotal: maxExpenseTotal(),
    });
  } catch (err) {
    if (err instanceof FinanceError) throw financeToApiError(err);
    throw err;
  }
  // A client-sent total is an expectation only: it must match the
  // computed total exactly (api-spec: the response total is computed).
  if (input.totalAmount !== 0n && input.totalAmount !== result.total) {
    throw new ApiError("SUM_MISMATCH", t("errors.sumMismatch"), 422, {
      total_amount: "total_does_not_match_computed",
    });
  }
  return { totalAmount: result.total, splits: result.shares, itemized: result };
}

/**
 * Every referenced member (payer or participant) must belong to THIS group
 * and be allowed to participate: ACTIVE members and INVITED guests (an
 * invited-but-unclaimed guest still shares the group's expenses; only
 * INACTIVE is the "عضو غیرفعال" of financial-rules §10.8).
 */
async function assertMembersParticipable(
  client: PoolClient,
  groupId: string,
  memberIds: string[],
): Promise<void> {
  const unique = [...new Set(memberIds)];
  const { rows } = await client.query<{ id: string; status: string }>(
    "SELECT id, status FROM group_members WHERE group_id = $1 AND id = ANY($2::uuid[])",
    [groupId, unique],
  );
  const byId = new Map(rows.map((r) => [r.id, r.status]));
  for (const memberId of unique) {
    const status = byId.get(memberId);
    if (status === undefined) {
      throw new ApiError("MEMBER_NOT_IN_GROUP", t("errors.memberNotInGroup"), 422);
    }
    if (status === "INACTIVE") {
      throw new ApiError("MEMBER_INACTIVE", t("errors.memberNotParticipable"), 422);
    }
  }
}

/** The category, when given, must belong to this group (composite scoping)
 *  and must not be archived (archived = no longer used for new expenses). */
async function assertCategoryUsable(
  client: PoolClient,
  groupId: string,
  categoryId: string | null,
): Promise<void> {
  if (categoryId === null) return;
  const { rows } = await client.query<{ archived_at: Date | null }>(
    "SELECT archived_at FROM categories WHERE id = $1 AND group_id = $2",
    [categoryId, groupId],
  );
  if (rows.length === 0) {
    throw new ApiError("CATEGORY_NOT_FOUND", t("errors.categoryNotFound"), 404);
  }
  if (rows[0].archived_at) {
    throw new ApiError("CATEGORY_ARCHIVED", t("errors.categoryArchived"), 422);
  }
}

/** financial-rules §5: Σ payers = total, validated only (never computed).
 *  For ITEMIZED the total is the finance module's computed total. */
function assertPayerSum(input: ExpenseInput, totalAmount: bigint): void {
  const seen = new Set<string>();
  let sum = 0n;
  for (const payer of input.payers) {
    if (seen.has(payer.memberId)) {
      throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
        payers: "duplicate_payer",
      });
    }
    seen.add(payer.memberId);
    if (payer.amount <= 0n) {
      throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
        payers: "payer_amount_must_be_positive",
      });
    }
    sum += payer.amount;
  }
  if (sum !== totalAmount) {
    throw new ApiError("PAYER_SUM_MISMATCH", t("errors.payerSumMismatch"), 422);
  }
}

/** Shared domain validation for create / edit / preview. The payer-sum
 *  rule (§5) is enforced on writes; preview skips it (see previewExpense). */
async function validateExpenseDomain(
  client: PoolClient,
  groupId: string,
  input: ExpenseInput,
  enforcePayerSum = true,
): Promise<ComputedExpense> {
  // For ITEMIZED the participants are the union of the item assignees.
  const participantIds =
    input.splitMethod === "ITEMIZED"
      ? (input.items ?? []).flatMap((item) => item.assignments.map((a) => a.memberId))
      : input.participants.map((p) => p.memberId);
  await assertMembersParticipable(client, groupId, [
    ...input.payers.map((p) => p.memberId),
    ...participantIds,
  ]);
  await assertCategoryUsable(client, groupId, input.categoryId);
  const computed = computeExpense(input);
  if (enforcePayerSum) assertPayerSum(input, computed.totalAmount);
  return computed;
}

function buildSnapshot(input: ExpenseInput, computed: ComputedExpense): ExpenseSnapshot {
  const snapshot: ExpenseSnapshot = {
    description: input.description,
    total_amount: computed.totalAmount.toString(),
    split_method: input.splitMethod,
    expense_date: input.expenseDate,
    category_id: input.categoryId,
    note: input.note,
    payers: input.payers.map((p) => ({ member_id: p.memberId, amount: p.amount.toString() })),
    splits: computed.splits.map((s) => ({
      member_id: s.memberId,
      share_amount: s.share.toString(),
    })),
  };
  if (computed.itemized) {
    snapshot.items = (input.items ?? []).map((item) => ({
      name: item.name,
      line_total: item.lineTotal.toString(),
      quantity: item.quantity,
      assignments: item.assignments.map((a) => ({
        member_id: a.memberId,
        weight: a.weight.toString(),
      })),
    }));
    snapshot.adjustments = computed.itemized.adjustments.map((adj) => ({
      type: adj.type,
      mode: adj.mode,
      value_permille: adj.valuePermille !== null ? Number(adj.valuePermille) : null,
      value: adj.valueAmount !== null ? adj.valueAmount.toString() : null,
      split_type: adj.splitType,
      computed_amount: adj.computedAmount.toString(),
    }));
  }
  return snapshot;
}

async function loadPayersSplits(
  client: PoolClient,
  expenseId: string,
): Promise<{ payers: PublicPayer[]; splits: PublicSplit[] }> {
  const { rows: payerRows } = await client.query<{ member_id: string; amount: string }>(
    "SELECT member_id, amount::text AS amount FROM expense_payers WHERE expense_id = $1 ORDER BY member_id ASC",
    [expenseId],
  );
  const { rows: splitRows } = await client.query<{ member_id: string; share_amount: string }>(
    "SELECT member_id, share_amount::text AS share_amount FROM expense_splits WHERE expense_id = $1 ORDER BY member_id ASC",
    [expenseId],
  );
  return {
    payers: payerRows.map((r) => ({ member_id: r.member_id, amount: Number(BigInt(r.amount)) })),
    splits: splitRows.map((r) => ({
      member_id: r.member_id,
      share_amount: Number(BigInt(r.share_amount)),
    })),
  };
}

function toPublicExpense(
  row: ExpenseRow,
  children: { payers: PublicPayer[]; splits: PublicSplit[] },
): PublicExpense {
  return {
    id: row.id,
    group_id: row.group_id,
    created_by_member_id: row.created_by_member_id,
    description: row.description,
    // Amounts are ≤ MAX_EXPENSE_TOTAL by construction, so the api-spec
    // JSON-number representation is always exact.
    total_amount: Number(BigInt(row.total_amount)),
    split_method: row.split_method,
    expense_date: row.expense_date,
    category_id: row.category_id,
    note: row.note,
    current_version: row.current_version,
    status: row.status,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    payers: children.payers,
    splits: children.splits,
  };
}

async function loadExpenseRow(
  client: PoolClient,
  groupId: string,
  expenseId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<ExpenseRow | null> {
  const { rows } = await client.query<ExpenseRow>(
    `SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE id = $1 AND group_id = $2${opts.forUpdate ? " FOR UPDATE" : ""}`,
    [expenseId, groupId],
  );
  return rows[0] ?? null;
}

/** Edit/delete permission (spec §2 matrix, financial-rules §9): creator or Admin+. */
function assertCanModify(member: MemberRow, expense: ExpenseRow): void {
  if (expense.created_by_member_id !== member.id && !ADMIN_ROLES.includes(member.role)) {
    throw new ApiError("FORBIDDEN", t("errors.forbidden"), 403);
  }
}

async function insertChildren(
  client: PoolClient,
  groupId: string,
  expenseId: string,
  input: ExpenseInput,
  splits: MemberShare[],
): Promise<void> {
  for (const payer of input.payers) {
    await client.query(
      "INSERT INTO expense_payers (expense_id, group_id, member_id, amount) VALUES ($1, $2, $3, $4)",
      [expenseId, groupId, payer.memberId, payer.amount.toString()],
    );
  }
  for (const split of splits) {
    await client.query(
      "INSERT INTO expense_splits (expense_id, group_id, member_id, share_amount) VALUES ($1, $2, $3, $4)",
      [expenseId, groupId, split.memberId, split.share.toString()],
    );
  }
}

/** Persists items, assignments and adjustments for an ITEMIZED expense;
 *  computed_amount comes from the finance breakdown (pipeline order). */
async function insertItemizedChildren(
  client: PoolClient,
  groupId: string,
  expenseId: string,
  input: ExpenseInput,
  itemized: ItemizedResult,
): Promise<void> {
  const items = input.items ?? [];
  for (const [index, item] of items.entries()) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO expense_items (expense_id, group_id, name, line_total, quantity, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [expenseId, groupId, item.name, item.lineTotal.toString(), item.quantity, index],
    );
    const itemId = rows[0].id;
    for (const assignment of item.assignments) {
      await client.query(
        `INSERT INTO expense_item_assignments (item_id, expense_id, group_id, member_id, weight)
         VALUES ($1, $2, $3, $4, $5)`,
        [itemId, expenseId, groupId, assignment.memberId, assignment.weight.toString()],
      );
    }
  }
  for (const adj of itemized.adjustments) {
    await client.query(
      `INSERT INTO expense_adjustments
         (expense_id, group_id, type, mode, value_permille, value_amount, split_type, computed_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        expenseId,
        groupId,
        adj.type,
        adj.mode,
        adj.valuePermille !== null ? Number(adj.valuePermille) : null,
        adj.valueAmount !== null ? adj.valueAmount.toString() : null,
        adj.splitType,
        adj.computedAmount.toString(),
      ],
    );
  }
}

/** Removes the itemized children (edit replaces them atomically; the
 *  prior content is preserved in expense_versions). */
async function deleteItemizedChildren(client: PoolClient, expenseId: string): Promise<void> {
  await client.query("DELETE FROM expense_item_assignments WHERE expense_id = $1", [expenseId]);
  await client.query("DELETE FROM expense_items WHERE expense_id = $1", [expenseId]);
  await client.query("DELETE FROM expense_adjustments WHERE expense_id = $1", [expenseId]);
}

/** Loads the stored itemized content of an expense (input-shaped items +
 *  the stored adjustment rows with their computed amounts). */
async function loadItemizedChildren(
  client: PoolClient,
  expenseId: string,
): Promise<{
  items: ExpenseItemInput[];
  adjustments: ExpenseAdjustmentInput[];
  computedAmounts: Map<string, bigint>;
}> {
  const { rows: itemRows } = await client.query<{
    id: string;
    name: string;
    line_total: string;
    quantity: number;
  }>(
    `SELECT id, name, line_total::text AS line_total, quantity
       FROM expense_items WHERE expense_id = $1 ORDER BY sort_order ASC, created_at ASC`,
    [expenseId],
  );
  const items: ExpenseItemInput[] = [];
  for (const row of itemRows) {
    const { rows: assignmentRows } = await client.query<{ member_id: string; weight: string }>(
      `SELECT member_id, weight::text AS weight FROM expense_item_assignments
        WHERE item_id = $1 ORDER BY member_id ASC`,
      [row.id],
    );
    items.push({
      name: row.name,
      lineTotal: BigInt(row.line_total),
      quantity: row.quantity,
      assignments: assignmentRows.map((a) => ({
        memberId: a.member_id,
        weight: BigInt(a.weight),
      })),
    });
  }
  const { rows: adjustmentRows } = await client.query<{
    type: AdjustmentType;
    mode: AdjustmentMode;
    value_permille: number | null;
    value_amount: string | null;
    split_type: AdjustmentSplitType;
    computed_amount: string;
  }>(
    `SELECT type, mode, value_permille, value_amount::text AS value_amount, split_type,
            computed_amount::text AS computed_amount
       FROM expense_adjustments WHERE expense_id = $1`,
    [expenseId],
  );
  const computedAmounts = new Map<string, bigint>();
  const adjustments = adjustmentRows.map((row) => {
    computedAmounts.set(row.type, BigInt(row.computed_amount));
    return {
      type: row.type,
      mode: row.mode,
      valuePermille: row.value_permille !== null ? BigInt(row.value_permille) : undefined,
      valueAmount: row.value_amount !== null ? BigInt(row.value_amount) : undefined,
      splitType: row.split_type,
    };
  });
  return { items, adjustments, computedAmounts };
}

/**
 * Recomputes the itemized breakdown from stored (or input) content via
 * the finance module and shapes it for API responses. The breakdown is a
 * pure function of the content, so it can never drift from the persisted
 * splits. `capToTotal` pins the cap check to the expense's own total so
 * a later cap-config change cannot make a stored expense unreadable.
 */
function toPublicItemized(
  items: ExpenseItemInput[],
  result: ItemizedResult,
): PublicItemizedBreakdown {
  return {
    subtotal: Number(result.subtotal),
    net: Number(result.net),
    items: result.items.map((item, index) => ({
      name: item.name,
      line_total: Number(item.lineTotal),
      quantity: items[index].quantity,
      assignments: items[index].assignments.map((a) => ({
        member_id: a.memberId,
        weight: Number(a.weight),
      })),
      shares: item.shares.map((s) => ({ member_id: s.memberId, share_amount: Number(s.share) })),
    })),
    adjustments: result.adjustments.map((adj) => ({
      type: adj.type,
      mode: adj.mode,
      value_permille: adj.valuePermille !== null ? Number(adj.valuePermille) : null,
      value: adj.valueAmount !== null ? Number(adj.valueAmount) : null,
      split_type: adj.splitType,
      computed_amount: Number(adj.computedAmount),
      deltas: adj.deltas.map((d) => ({ member_id: d.memberId, share_amount: Number(d.share) })),
    })),
  };
}

function recomputeItemized(
  items: ExpenseItemInput[],
  adjustments: ExpenseAdjustmentInput[],
  totalCap: bigint,
): ItemizedResult {
  try {
    return computeItemized({ items, adjustments, maxTotal: totalCap });
  } catch (err) {
    if (err instanceof FinanceError) throw financeToApiError(err);
    throw err;
  }
}

async function insertVersion(
  client: PoolClient,
  groupId: string,
  expenseId: string,
  versionNumber: number,
  changeType: ExpenseChangeType,
  snapshot: ExpenseSnapshot,
  editedByMemberId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO expense_versions (expense_id, group_id, version_number, change_type, snapshot, edited_by_member_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [expenseId, groupId, versionNumber, changeType, JSON.stringify(snapshot), editedByMemberId],
  );
}

export interface WriteContext {
  idempotencyKey: string;
  requestHash: string;
  clock?: Clock;
}

/** POST /groups/{id}/expenses — create (EXP-1..3, EXP-8, EXP-9). */
export async function createExpense(
  userId: string,
  groupId: string,
  input: ExpenseInput,
  ctx: WriteContext,
): Promise<{ status: number; body: PublicExpense }> {
  assertExpenseDateAllowed(input.expenseDate, ctx.clock ?? systemClock);
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const idem = await beginIdempotent<PublicExpense>(
      client,
      userId,
      ctx.idempotencyKey,
      ctx.requestHash,
    );
    if (idem.kind === "replay") return { status: idem.status, body: idem.body };

    const computed = await validateExpenseDomain(client, groupId, input);

    const { rows } = await client.query<ExpenseRow>(
      `INSERT INTO expenses
         (group_id, created_by_member_id, description, total_amount, split_method,
          expense_date, category_id, note, current_version, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, 'active')
       RETURNING ${EXPENSE_COLUMNS}`,
      [
        groupId,
        member.id,
        input.description,
        computed.totalAmount.toString(),
        input.splitMethod,
        input.expenseDate,
        input.categoryId,
        input.note,
      ],
    );
    const expense = rows[0];
    await insertChildren(client, groupId, expense.id, input, computed.splits);
    if (computed.itemized) {
      await insertItemizedChildren(client, groupId, expense.id, input, computed.itemized);
    }
    const snapshot = buildSnapshot(input, computed);
    await insertVersion(client, groupId, expense.id, 1, "CREATE", snapshot, member.id);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "EXPENSE_CREATED",
      entityType: "expense",
      entityId: expense.id,
      summary: { total_amount: computed.totalAmount.toString(), split_method: input.splitMethod },
    });
    await createNotificationsForEvent(client, {
      groupId,
      actorUserId: userId,
      type: "EXPENSE_CREATED",
      payload: {
        expense_id: expense.id,
        description: input.description,
        amount: computed.totalAmount.toString(),
      },
    });
    const body = toPublicExpense(expense, await loadPayersSplits(client, expense.id));
    await completeIdempotent(client, userId, ctx.idempotencyKey, 201, body);
    return { status: 201, body };
  });
  logger.info("expense created", { group_id: groupId, expense_id: result.body.id });
  return result;
}

/**
 * POST /groups/{id}/expenses/preview — full validation + computation, no
 * writes. ONE deliberate exception: the payer-sum rule is NOT enforced
 * here. For ITEMIZED expenses the total is computed by the server, so a
 * client cannot state a matching payer sum before previewing — the UI
 * previews with a placeholder payer amount to learn the total, then
 * submits with the real amounts (ExpenseForm.buildItemizedBody). The
 * rule stays fully enforced on create/edit, so no write can violate §5.
 * (Found by the Phase 10 E2E suite, T10.3: preview previously rejected
 * every itemized request whose payer amount was not pre-filled with the
 * exact computed total, which also broke submit-with-empty-payer.)
 */
export async function previewExpense(
  userId: string,
  groupId: string,
  input: ExpenseInput,
  clock: Clock = systemClock,
): Promise<{
  total_amount: number;
  splits: PublicSplit[];
  itemized?: PublicItemizedBreakdown;
}> {
  assertExpenseDateAllowed(input.expenseDate, clock);
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const computed = await validateExpenseDomain(client, groupId, input, false);
    return {
      total_amount: Number(computed.totalAmount),
      splits: computed.splits.map((s) => ({
        member_id: s.memberId,
        share_amount: Number(s.share),
      })),
      ...(computed.itemized
        ? { itemized: toPublicItemized(input.items ?? [], computed.itemized) }
        : {}),
    };
  });
}

export interface ListExpensesFilters {
  from?: string;
  to?: string;
  categoryId?: string;
  memberId?: string;
  includeDeleted?: boolean;
  limit?: number;
  cursor?: string;
}

interface CursorPayload {
  d: string;
  c: string;
  i: string;
}

function encodeCursor(row: ExpenseRow): string {
  const payload: CursorPayload = {
    d: row.expense_date,
    c: row.created_at.toISOString(),
    i: row.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as CursorPayload;
    if (
      typeof parsed.d !== "string" ||
      typeof parsed.c !== "string" ||
      typeof parsed.i !== "string"
    ) {
      throw new Error("bad cursor");
    }
    return parsed;
  } catch {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      cursor: "cursor_invalid",
    });
  }
}

/** GET /groups/{id}/expenses — cursor-paginated list (api-spec). */
export async function listExpenses(
  userId: string,
  groupId: string,
  filters: ListExpensesFilters = {},
): Promise<{ expenses: PublicExpense[]; next_cursor: string | null }> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const includeDeleted = filters.includeDeleted ?? false;
    if (includeDeleted) requireRole(member, ...ADMIN_ROLES);

    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
    const conditions: string[] = ["group_id = $1"];
    const params: unknown[] = [groupId];
    if (!includeDeleted) conditions.push("status = 'active'");
    if (filters.from) {
      params.push(filters.from);
      conditions.push(`expense_date >= $${params.length}::date`);
    }
    if (filters.to) {
      params.push(filters.to);
      conditions.push(`expense_date <= $${params.length}::date`);
    }
    if (filters.categoryId) {
      params.push(filters.categoryId);
      conditions.push(`category_id = $${params.length}::uuid`);
    }
    if (filters.memberId) {
      params.push(filters.memberId);
      conditions.push(
        `(EXISTS (SELECT 1 FROM expense_payers p WHERE p.expense_id = expenses.id AND p.member_id = $${params.length}::uuid)
          OR EXISTS (SELECT 1 FROM expense_splits s WHERE s.expense_id = expenses.id AND s.member_id = $${params.length}::uuid))`,
      );
    }
    if (filters.cursor) {
      const cursor = decodeCursor(filters.cursor);
      params.push(cursor.d, cursor.c, cursor.i);
      conditions.push(
        `(expense_date, created_at, id) < ($${params.length - 2}::date, $${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }
    params.push(limit + 1);
    const { rows } = await client.query<ExpenseRow>(
      `SELECT ${EXPENSE_COLUMNS} FROM expenses
        WHERE ${conditions.join(" AND ")}
        ORDER BY expense_date DESC, created_at DESC, id DESC
        LIMIT $${params.length}`,
      params,
    );
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const expenses: PublicExpense[] = [];
    for (const row of page) {
      expenses.push(toPublicExpense(row, await loadPayersSplits(client, row.id)));
    }
    return {
      expenses,
      next_cursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    };
  });
}

/** GET /groups/{id}/expenses/{eid} — detail with payers + splits. */
export async function getExpense(
  userId: string,
  groupId: string,
  expenseId: string,
): Promise<PublicExpense> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const expense = await loadExpenseRow(client, groupId, expenseId);
    if (!expense) throw expenseNotFound();
    if (expense.status === "deleted") {
      // Deleted expenses stay visible to their creator and Admin+ only;
      // for everyone else they simply do not exist (404, no leak).
      if (expense.created_by_member_id !== member.id && !ADMIN_ROLES.includes(member.role)) {
        throw expenseNotFound();
      }
    }
    const body = toPublicExpense(expense, await loadPayersSplits(client, expense.id));
    if (expense.split_method === "ITEMIZED") {
      // The breakdown is a pure function of the stored content: recompute
      // it via the finance module so it can never drift from the splits.
      const stored = await loadItemizedChildren(client, expense.id);
      const result = recomputeItemized(
        stored.items,
        stored.adjustments,
        BigInt(expense.total_amount),
      );
      const breakdown = toPublicItemized(stored.items, result);
      body.items = breakdown.items;
      body.adjustments = breakdown.adjustments.map((adj) => ({
        type: adj.type,
        mode: adj.mode,
        value_permille: adj.value_permille,
        value: adj.value,
        split_type: adj.split_type,
        computed_amount: adj.computed_amount,
      }));
    }
    return body;
  });
}

/** PUT /groups/{id}/expenses/{eid} — edit with optimistic locking (EXP-6). */
export async function updateExpense(
  userId: string,
  groupId: string,
  expenseId: string,
  input: ExpenseInput & { expectedVersion: number },
  ctx: WriteContext,
): Promise<{ status: number; body: PublicExpense }> {
  assertExpenseDateAllowed(input.expenseDate, ctx.clock ?? systemClock);
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const idem = await beginIdempotent<PublicExpense>(
      client,
      userId,
      ctx.idempotencyKey,
      ctx.requestHash,
    );
    if (idem.kind === "replay") return { status: idem.status, body: idem.body };

    const expense = await loadExpenseRow(client, groupId, expenseId, { forUpdate: true });
    if (!expense || expense.status === "deleted") throw expenseNotFound();
    assertCanModify(member, expense);
    if (expense.current_version !== input.expectedVersion) {
      throw new ApiError("VERSION_CONFLICT", t("errors.versionConflict"), 409);
    }

    const computed = await validateExpenseDomain(client, groupId, input);
    const newVersion = expense.current_version + 1;
    const { rows } = await client.query<ExpenseRow>(
      `UPDATE expenses
          SET description = $3, total_amount = $4, split_method = $5, expense_date = $6,
              category_id = $7, note = $8, current_version = $9, updated_at = now()
        WHERE id = $1 AND group_id = $2
        RETURNING ${EXPENSE_COLUMNS}`,
      [
        expenseId,
        groupId,
        input.description,
        computed.totalAmount.toString(),
        input.splitMethod,
        input.expenseDate,
        input.categoryId,
        input.note,
        newVersion,
      ],
    );
    await client.query("DELETE FROM expense_payers WHERE expense_id = $1", [expenseId]);
    await client.query("DELETE FROM expense_splits WHERE expense_id = $1", [expenseId]);
    await insertChildren(client, groupId, expenseId, input, computed.splits);
    await deleteItemizedChildren(client, expenseId);
    if (computed.itemized) {
      await insertItemizedChildren(client, groupId, expenseId, input, computed.itemized);
    }
    const snapshot = buildSnapshot(input, computed);
    await insertVersion(client, groupId, expenseId, newVersion, "UPDATE", snapshot, member.id);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "EXPENSE_UPDATED",
      entityType: "expense",
      entityId: expenseId,
      summary: { version: newVersion, total_amount: computed.totalAmount.toString() },
    });
    await createNotificationsForEvent(client, {
      groupId,
      actorUserId: userId,
      type: "EXPENSE_UPDATED",
      payload: {
        expense_id: expenseId,
        description: input.description,
        amount: computed.totalAmount.toString(),
      },
    });
    const body = toPublicExpense(rows[0], await loadPayersSplits(client, expenseId));
    await completeIdempotent(client, userId, ctx.idempotencyKey, 200, body);
    return { status: 200, body };
  });
  logger.info("expense updated", { group_id: groupId, expense_id: expenseId });
  return result;
}

/** DELETE /groups/{id}/expenses/{eid} — soft delete (EXP-7). */
export async function deleteExpense(
  userId: string,
  groupId: string,
  expenseId: string,
  ctx: WriteContext,
): Promise<{ status: number; body: { ok: true } }> {
  const result = await withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const idem = await beginIdempotent<{ ok: true }>(
      client,
      userId,
      ctx.idempotencyKey,
      ctx.requestHash,
    );
    if (idem.kind === "replay") return { status: idem.status, body: idem.body };

    const expense = await loadExpenseRow(client, groupId, expenseId, { forUpdate: true });
    if (!expense || expense.status === "deleted") throw expenseNotFound();
    assertCanModify(member, expense);

    const newVersion = expense.current_version + 1;
    await client.query(
      `UPDATE expenses
          SET status = 'deleted', deleted_at = now(), deleted_by_member_id = $3,
              current_version = $4, updated_at = now()
        WHERE id = $1 AND group_id = $2`,
      [expenseId, groupId, member.id, newVersion],
    );
    // The DELETE version snapshots the last live content (what was removed).
    const children = await loadPayersSplits(client, expenseId);
    const snapshot: ExpenseSnapshot = {
      description: expense.description,
      total_amount: BigInt(expense.total_amount).toString(),
      split_method: expense.split_method,
      expense_date: expense.expense_date,
      category_id: expense.category_id,
      note: expense.note,
      payers: children.payers.map((p) => ({ member_id: p.member_id, amount: String(p.amount) })),
      splits: children.splits.map((s) => ({
        member_id: s.member_id,
        share_amount: String(s.share_amount),
      })),
    };
    if (expense.split_method === "ITEMIZED") {
      const stored = await loadItemizedChildren(client, expenseId);
      snapshot.items = stored.items.map((item) => ({
        name: item.name,
        line_total: item.lineTotal.toString(),
        quantity: item.quantity,
        assignments: item.assignments.map((a) => ({
          member_id: a.memberId,
          weight: a.weight.toString(),
        })),
      }));
      snapshot.adjustments = stored.adjustments.map((adj) => ({
        type: adj.type,
        mode: adj.mode,
        value_permille: adj.valuePermille !== undefined ? Number(adj.valuePermille) : null,
        value: adj.valueAmount !== undefined ? adj.valueAmount.toString() : null,
        split_type: adj.splitType,
        computed_amount: (stored.computedAmounts.get(adj.type) as bigint).toString(),
      }));
    }
    await insertVersion(client, groupId, expenseId, newVersion, "DELETE", snapshot, member.id);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "EXPENSE_DELETED",
      entityType: "expense",
      entityId: expenseId,
      summary: { version: newVersion },
    });
    await createNotificationsForEvent(client, {
      groupId,
      actorUserId: userId,
      type: "EXPENSE_DELETED",
      payload: {
        expense_id: expenseId,
        description: expense.description,
        amount: expense.total_amount,
      },
    });
    const body = { ok: true } as const;
    await completeIdempotent(client, userId, ctx.idempotencyKey, 200, body);
    return { status: 200, body };
  });
  logger.info("expense soft-deleted", { group_id: groupId, expense_id: expenseId });
  return result;
}

/** GET /groups/{id}/expenses/{eid}/versions — full version history. */
export async function listExpenseVersions(
  userId: string,
  groupId: string,
  expenseId: string,
): Promise<PublicExpenseVersion[]> {
  return withUserTransaction(userId, async (client) => {
    const member = await resolveMembership(client, groupId, userId);
    const expense = await loadExpenseRow(client, groupId, expenseId);
    if (!expense) throw expenseNotFound();
    if (
      expense.status === "deleted" &&
      expense.created_by_member_id !== member.id &&
      !ADMIN_ROLES.includes(member.role)
    ) {
      throw expenseNotFound();
    }
    const { rows } = await client.query<{
      version_number: number;
      change_type: string;
      edited_by_member_id: string;
      created_at: Date;
      snapshot: ExpenseSnapshot;
    }>(
      `SELECT version_number, change_type, edited_by_member_id, created_at, snapshot
         FROM expense_versions WHERE expense_id = $1 AND group_id = $2
        ORDER BY version_number ASC`,
      [expenseId, groupId],
    );
    return rows.map((r) => ({
      version_number: r.version_number,
      change_type: r.change_type,
      edited_by_member_id: r.edited_by_member_id,
      created_at: r.created_at.toISOString(),
      snapshot: r.snapshot,
    }));
  });
}
