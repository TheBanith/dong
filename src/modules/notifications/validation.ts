import { z } from "zod";

import type { NotificationType } from "@/db/schema";

/**
 * Zod schemas at the API boundary for notifications (P5, layer 1).
 */

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const uuidString = z.string().regex(UUID_RE, "uuid_invalid");

/** POST /notifications/read — either an explicit id list or { all: true }. */
export const markReadBodySchema = z
  .object({
    ids: z.array(uuidString).min(1, "ids_empty").max(500, "ids_too_many").optional(),
    all: z.boolean().optional(),
  })
  .refine((body) => body.all === true || (body.ids !== undefined && body.ids.length > 0), {
    message: "ids_or_all_required",
  });

const toggleMapSchema = z
  .object({
    EXPENSE_CREATED: z.boolean().optional(),
    EXPENSE_UPDATED: z.boolean().optional(),
    EXPENSE_DELETED: z.boolean().optional(),
    SETTLEMENT_CREATED: z.boolean().optional(),
    SETTLEMENT_VOIDED: z.boolean().optional(),
    MEMBER_INVITED: z.boolean().optional(),
  })
  .strict();

// Compile-time guard: the toggle map must cover every notification type.
const _toggleCoverage: Record<NotificationType, true> = {
  EXPENSE_CREATED: true,
  EXPENSE_UPDATED: true,
  EXPENSE_DELETED: true,
  SETTLEMENT_CREATED: true,
  SETTLEMENT_VOIDED: true,
  MEMBER_INVITED: true,
};
void _toggleCoverage;

/** PUT /notification-preferences — every field optional (merge semantics). */
export const preferencesBodySchema = z
  .object({
    inapp_enabled: z.boolean().optional(),
    email_enabled: z.boolean().optional(),
    inapp: toggleMapSchema.optional(),
    email: toggleMapSchema.optional(),
  })
  .strict();

export type MarkReadBody = z.infer<typeof markReadBodySchema>;
export type PreferencesBody = z.infer<typeof preferencesBodySchema>;
