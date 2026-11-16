import type { PoolClient } from "pg";

import { systemClock, type Clock } from "@/adapters/clock";
import type { ExpenseChangeType, SplitMethod } from "@/db/schema";
import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  computeSimpleSplit,
  DEFAULT_MAX_EXPENSE_TOTAL,
  FinanceError,
  type MemberShare,
} from "@/modules/finance";
import { writeAuditEvent } from "@/modules/groups/audit";
import {
  ADMIN_ROLES,
  requireRole,
  resolveMembership,
  type MemberRow,
} from "@/modules/groups/membership";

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

export interface ExpenseInput {
  description: string;
  totalAmount: bigint;
  /** YYYY-MM-DD (Gregorian storage; Jalali lives in the UI — ADR-010). */
  expenseDate: string;
  categoryId: string | null;
  note: string | null;
  splitMethod: SplitMethod;
  payers: ExpensePayerInput[];
  participants: ExpenseParticipantInput[];
}

export interface PublicPayer {
  member_id: string;
  amount: number;
}

export interface PublicSplit {
  member_id: string;
  share_amount: number;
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
    default:
      // EMPTY_PARTICIPANTS / DUPLICATE_MEMBER are request-shape problems.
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

/** financial-rules §5: Σ payers = total, validated only (never computed). */
function assertPayerSum(input: ExpenseInput): void {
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
  if (sum !== input.totalAmount) {
    throw new ApiError("PAYER_SUM_MISMATCH", t("errors.payerSumMismatch"), 422);
  }
}

/** Shared domain validation for create / edit / preview. */
async function validateExpenseDomain(
  client: PoolClient,
  groupId: string,
  input: ExpenseInput,
): Promise<MemberShare[]> {
  await assertMembersParticipable(client, groupId, [
    ...input.payers.map((p) => p.memberId),
    ...input.participants.map((p) => p.memberId),
  ]);
  await assertCategoryUsable(client, groupId, input.categoryId);
  assertPayerSum(input);
  return computeSplits(input);
}

function buildSnapshot(input: ExpenseInput, splits: MemberShare[]): ExpenseSnapshot {
  return {
    description: input.description,
    total_amount: input.totalAmount.toString(),
    split_method: input.splitMethod,
    expense_date: input.expenseDate,
    category_id: input.categoryId,
    note: input.note,
    payers: input.payers.map((p) => ({ member_id: p.memberId, amount: p.amount.toString() })),
    splits: splits.map((s) => ({ member_id: s.memberId, share_amount: s.share.toString() })),
  };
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

    const splits = await validateExpenseDomain(client, groupId, input);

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
        input.totalAmount.toString(),
        input.splitMethod,
        input.expenseDate,
        input.categoryId,
        input.note,
      ],
    );
    const expense = rows[0];
    await insertChildren(client, groupId, expense.id, input, splits);
    const snapshot = buildSnapshot(input, splits);
    await insertVersion(client, groupId, expense.id, 1, "CREATE", snapshot, member.id);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "EXPENSE_CREATED",
      entityType: "expense",
      entityId: expense.id,
      summary: { total_amount: input.totalAmount.toString(), split_method: input.splitMethod },
    });
    const body = toPublicExpense(expense, await loadPayersSplits(client, expense.id));
    await completeIdempotent(client, userId, ctx.idempotencyKey, 201, body);
    return { status: 201, body };
  });
  logger.info("expense created", { group_id: groupId, expense_id: result.body.id });
  return result;
}

/** POST /groups/{id}/expenses/preview — full validation + computation, no writes. */
export async function previewExpense(
  userId: string,
  groupId: string,
  input: ExpenseInput,
  clock: Clock = systemClock,
): Promise<{ total_amount: number; splits: PublicSplit[] }> {
  assertExpenseDateAllowed(input.expenseDate, clock);
  return withUserTransaction(userId, async (client) => {
    await resolveMembership(client, groupId, userId);
    const splits = await validateExpenseDomain(client, groupId, input);
    return {
      total_amount: Number(input.totalAmount),
      splits: splits.map((s) => ({
        member_id: s.memberId,
        share_amount: Number(s.share),
      })),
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
    return toPublicExpense(expense, await loadPayersSplits(client, expense.id));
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

    const splits = await validateExpenseDomain(client, groupId, input);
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
        input.totalAmount.toString(),
        input.splitMethod,
        input.expenseDate,
        input.categoryId,
        input.note,
        newVersion,
      ],
    );
    await client.query("DELETE FROM expense_payers WHERE expense_id = $1", [expenseId]);
    await client.query("DELETE FROM expense_splits WHERE expense_id = $1", [expenseId]);
    await insertChildren(client, groupId, expenseId, input, splits);
    const snapshot = buildSnapshot(input, splits);
    await insertVersion(client, groupId, expenseId, newVersion, "UPDATE", snapshot, member.id);
    await writeAuditEvent(client, {
      groupId,
      actorUserId: userId,
      actorMemberId: member.id,
      eventType: "EXPENSE_UPDATED",
      entityType: "expense",
      entityId: expenseId,
      summary: { version: newVersion, total_amount: input.totalAmount.toString() },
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
