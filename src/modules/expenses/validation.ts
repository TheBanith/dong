import { z } from "zod";

import type { Clock } from "@/adapters/clock";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { normalizeDigits } from "@/lib/digits";

/**
 * Zod schemas at the API boundary for expenses (P5, layer 1).
 *
 * Money arrives as a JSON number or a digit string (the UI sends strings so
 * Persian/Arabic digits and grouping separators survive — plan §4: digit
 * parsing lives in the Zod layer; all money MATH lives in finance).
 * Amounts become bigint here and never pass through float arithmetic.
 */

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const uuidString = z.string().regex(UUID_RE, "uuid_invalid");

/** Parses a Toman integer from a JSON number or digit string; null when invalid. */
export function tryParseToman(value: number | string): bigint | null {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return null;
    return BigInt(value);
  }
  const normalized = normalizeDigits(value.trim());
  if (!/^-?\d+$/.test(normalized)) return null;
  try {
    return BigInt(normalized);
  } catch {
    return null;
  }
}

const tomanAmount = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = tryParseToman(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "amount_invalid" });
    return z.NEVER;
  }
  return parsed;
});

const percentValue = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = typeof value === "number" ? value : Number(normalizeDigits(value.trim()));
  if (!Number.isFinite(parsed)) {
    ctx.addIssue({ code: "custom", message: "percent_invalid" });
    return z.NEVER;
  }
  return parsed;
});

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date_invalid")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "date_invalid");

export const SPLIT_METHOD_VALUES = ["EQUAL", "SHARES", "PERCENT", "EXACT", "ITEMIZED"] as const;

export const ADJUSTMENT_TYPE_VALUES = ["DISCOUNT", "SERVICE", "TAX", "TIP"] as const;
export const ADJUSTMENT_MODE_VALUES = ["PERCENT", "FIXED"] as const;
export const ADJUSTMENT_SPLIT_TYPE_VALUES = ["PROPORTIONAL", "EQUAL"] as const;

/** Integer ≥ 1 from a JSON number or digit string (item quantity). */
const quantityValue = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = typeof value === "number" ? value : Number(normalizeDigits(value.trim()));
  if (!Number.isInteger(parsed) || parsed < 1) {
    ctx.addIssue({ code: "custom", message: "quantity_invalid" });
    return z.NEVER;
  }
  return parsed;
});

/** Permille integer from a JSON number or digit string. Only the shape is
 *  checked here; the 0..1000 range is the finance module's call
 *  (INVALID_ADJUSTMENT, 422 — same split as PERCENT sums in Phase 3). */
const permilleValue = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = typeof value === "number" ? value : Number(normalizeDigits(value.trim()));
  if (!Number.isInteger(parsed)) {
    ctx.addIssue({ code: "custom", message: "value_permille_invalid" });
    return z.NEVER;
  }
  return parsed;
});

const expenseBodyObject = z.object({
  description: z.string().trim().min(1, "description_required").max(1000),
  // Optional at the schema level: required for the simple methods, while
  // ITEMIZED computes the total server-side (a sent total must match it).
  total_amount: tomanAmount.optional(),
  expense_date: dateString,
  category_id: uuidString.nullable().optional(),
  // CLARIFY C4: the note is capped at 500 characters.
  note: z.string().max(500, "note_too_long").nullable().optional(),
  split_method: z.enum(SPLIT_METHOD_VALUES),
  payers: z
    .array(z.object({ member_id: uuidString, amount: tomanAmount }))
    .min(1, "payers_required"),
  participants: z
    .array(
      z.object({
        member_id: uuidString,
        weight: tomanAmount.optional(),
        percent: percentValue.optional(),
        amount: tomanAmount.optional(),
      }),
    )
    .optional(),
  // ITEMIZED only (financial-rules §4.1, api-spec example shape). The
  // 100-item cap (C4) is enforced in the service (422 LIMIT_EXCEEDED).
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1, "item_name_required").max(200),
        line_total: tomanAmount,
        quantity: quantityValue.optional(),
        assignments: z
          .array(z.object({ member_id: uuidString, weight: tomanAmount }))
          .min(1, "assignments_required"),
      }),
    )
    .optional(),
  adjustments: z
    .array(
      z.object({
        type: z.enum(ADJUSTMENT_TYPE_VALUES),
        mode: z.enum(ADJUSTMENT_MODE_VALUES),
        value_permille: permilleValue.optional(),
        value: tomanAmount.optional(),
        split_type: z.enum(ADJUSTMENT_SPLIT_TYPE_VALUES),
      }),
    )
    .optional(),
});

/** Per-method required fields: the split method decides the body shape. */
function refineExpenseBody(
  body: z.infer<typeof expenseBodyObject>,
  ctx: z.RefinementCtx,
): void {
  if (body.split_method === "ITEMIZED") {
    if (!body.items || body.items.length === 0) {
      ctx.addIssue({ code: "custom", path: ["items"], message: "items_required" });
    }
    return;
  }
  if (body.total_amount === undefined) {
    ctx.addIssue({ code: "custom", path: ["total_amount"], message: "total_required" });
  }
  if (!body.participants || body.participants.length === 0) {
    ctx.addIssue({ code: "custom", path: ["participants"], message: "participants_required" });
  }
}

export const expenseBodySchema = expenseBodyObject.superRefine(refineExpenseBody);

export const expenseUpdateSchema = expenseBodyObject
  .extend({
    expected_version: z.number().int().min(1),
  })
  .superRefine(refineExpenseBody);

export type ExpenseBody = z.infer<typeof expenseBodySchema>;
export type ExpenseUpdateBody = z.infer<typeof expenseUpdateSchema>;

/** The Idempotency-Key header is mandatory on financial writes (api-spec, ADR-008). */
export function requireIdempotencyKey(req: Request): string {
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key || key.length > 128) {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      "idempotency-key": "idempotency_key_required",
    });
  }
  return key;
}

/** Today's date (YYYY-MM-DD) in Asia/Tehran for the given clock (ADR-010). */
export function tehranToday(clock: Clock): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(clock.now());
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * CLARIFY C3: expense_date may be at most one day in the future (relative
 * to Asia/Tehran today); anything further is a validation error.
 */
export function assertExpenseDateAllowed(expenseDate: string, clock: Clock): void {
  const maxDate = addDays(tehranToday(clock), 1);
  if (expenseDate > maxDate) {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      expense_date: "expense_date_too_far_in_future",
    });
  }
}
