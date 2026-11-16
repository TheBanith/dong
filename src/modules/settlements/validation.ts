import { z } from "zod";

import type { Clock } from "@/adapters/clock";
import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";
import { tehranToday, tryParseToman } from "@/modules/expenses/validation";

/**
 * Zod schemas at the API boundary for settlements (P5, layer 1). Money
 * arrives as a JSON number or digit string and becomes bigint here (the
 * shared Toman parser from the expenses module — Persian/Arabic digits
 * accepted); all money MATH lives in src/modules/finance (P1).
 */

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const uuidString = z.string().regex(UUID_RE, "uuid_invalid");

const positiveToman = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const parsed = tryParseToman(value);
  if (parsed === null) {
    ctx.addIssue({ code: "custom", message: "amount_invalid" });
    return z.NEVER;
  }
  if (parsed <= 0n) {
    ctx.addIssue({ code: "custom", message: "amount_must_be_positive" });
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

export const settlementBodySchema = z.object({
  payer_member_id: uuidString,
  receiver_member_id: uuidString,
  amount: positiveToman,
  // Optional: defaults to today (Asia/Tehran) in the service.
  settled_on: dateString.optional(),
  // CLARIFY C4: notes are capped at 500 characters (same cap as expenses).
  note: z.string().max(500, "note_too_long").nullable().optional(),
});

export const settlementVoidSchema = z.object({
  reason: z.string().trim().min(1, "reason_required").max(500, "reason_too_long"),
});

export type SettlementBody = z.infer<typeof settlementBodySchema>;
export type SettlementVoidBody = z.infer<typeof settlementVoidSchema>;

/**
 * A settlement records a payment that has already happened: `settled_on`
 * may be today or in the past, never in the future (Asia/Tehran "today"
 * via the Clock adapter, ADR-010).
 */
export function assertSettledOnAllowed(settledOn: string, clock: Clock): void {
  if (settledOn > tehranToday(clock)) {
    throw new ApiError("INVALID_DATE", t("errors.invalidSettlementDate"), 422, {
      settled_on: "settled_on_in_future",
    });
  }
}
